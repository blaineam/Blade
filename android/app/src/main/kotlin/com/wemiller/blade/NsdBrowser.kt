package com.wemiller.blade

import android.content.Context
import android.net.nsd.NsdManager
import android.net.nsd.NsdServiceInfo
import android.net.wifi.WifiManager
import com.wemiller.blade.nativetools.FoundService
import com.wemiller.blade.nativetools.ServiceBrowser
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

private inline fun quietly(body: () -> Unit) { try { body() } catch (_: Exception) {} }

/** Bonjour browsing on top of NsdManager. Holds a multicast lock while it listens, then lets it go. */
@Suppress("DEPRECATION") // resolveService is the only resolver before API 34; the replacement needs 34.
class NsdBrowser(private val context: Context) : ServiceBrowser {
    override fun browse(types: List<String>, seconds: Int): List<FoundService> {
        val nsd = context.getSystemService(Context.NSD_SERVICE) as? NsdManager ?: return emptyList()
        val wifi = context.applicationContext.getSystemService(Context.WIFI_SERVICE) as? WifiManager
        val lock = wifi?.createMulticastLock("blade-mdns")?.apply { setReferenceCounted(false); acquire() }
        val seen = ConcurrentHashMap<String, NsdServiceInfo>()
        val listeners = types.map { type ->
            object : NsdManager.DiscoveryListener {
                override fun onServiceFound(info: NsdServiceInfo) { seen["${info.serviceType}|${info.serviceName}"] = info }
                override fun onServiceLost(info: NsdServiceInfo) {}
                override fun onDiscoveryStarted(t: String) {}
                override fun onDiscoveryStopped(t: String) {}
                override fun onStartDiscoveryFailed(t: String, code: Int) {}
                override fun onStopDiscoveryFailed(t: String, code: Int) {}
            }.also { quietly { nsd.discoverServices("$type.", NsdManager.PROTOCOL_DNS_SD, it) } }
        }
        try { Thread.sleep(seconds * 1000L) } finally {
            listeners.forEach { quietly { nsd.stopServiceDiscovery(it) } }
        }
        // Resolve one at a time (older Android allows only one resolve in flight); a few seconds is the cap overall.
        val found = mutableListOf<FoundService>()
        try {
            val deadline = System.currentTimeMillis() + 6000
            for (info in seen.values.sortedBy { it.serviceName }.take(40)) {
                val left = deadline - System.currentTimeMillis()
                val done = CountDownLatch(1)
                var resolved: NsdServiceInfo? = null
                if (left > 0) {
                    quietly {
                        nsd.resolveService(info, object : NsdManager.ResolveListener {
                            override fun onResolveFailed(i: NsdServiceInfo, code: Int) { done.countDown() }
                            override fun onServiceResolved(i: NsdServiceInfo) { resolved = i; done.countDown() }
                        })
                        done.await(minOf(left, 1500), TimeUnit.MILLISECONDS)
                    }
                }
                val r = resolved
                found += FoundService(
                    name = info.serviceName, type = info.serviceType.trim('.').removeSuffix(".local").trim('.'),
                    address = r?.host?.hostAddress?.substringBefore('%'), port = r?.port?.takeIf { it > 0 },
                    txt = r?.attributes?.mapValues { (_, v) -> v?.toString(Charsets.UTF_8) ?: "" } ?: emptyMap(),
                )
            }
        } finally { quietly { lock?.release() } }
        return found
    }
}
