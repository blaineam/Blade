package com.wemiller.blade

import java.util.Base64
import org.bouncycastle.crypto.params.Ed25519PrivateKeyParameters
import org.bouncycastle.crypto.signers.Ed25519Signer

/**
 * TEST-ONLY signing key, so the tests can mint keys. It is a fixed seed that exists only in this file and
 * signs nothing real: the app's real keys are generated offline by the owner and only their public halves are ever built in.
 */
object Fixtures {
    private val seed = ByteArray(32) { (it * 7 + 3).toByte() }
    private val priv = Ed25519PrivateKeyParameters(seed, 0)
    val publicKey: ByteArray = priv.generatePublicKey().encoded
    val otherPublicKey: ByteArray = Ed25519PrivateKeyParameters(ByteArray(32) { (it + 11).toByte() }, 0).generatePublicKey().encoded

    private val enc = Base64.getUrlEncoder().withoutPadding()
    fun b64(s: String): String = enc.encodeToString(s.toByteArray())

    fun sign(text: String, key: Ed25519PrivateKeyParameters = priv): String {
        val s = Ed25519Signer()
        s.init(true, key)
        val m = text.toByteArray(Charsets.US_ASCII)
        s.update(m, 0, m.size)
        return enc.encodeToString(s.generateSignature())
    }

    fun key(
        id: String = "lic_test1", product: String = "blade-direct", features: List<String> = listOf("pro_launch"),
        iat: Long = 1_800_000_000, exp: Long = 0, account: String = "acct_test1", holder: String = "j***@e***.com", prefix: String = "BLD1", signer: Ed25519PrivateKeyParameters = priv,
    ): String {
        val f = features.joinToString(",") { "\"$it\"" }
        val claims = b64("""{"v":1,"id":"$id","p":"$product","f":[$f],"a":"$account","iat":$iat,"exp":$exp,"h":"$holder"}""")
        return "$prefix.$claims.${sign("$prefix.$claims", signer)}"
    }

    fun otherSigner() = Ed25519PrivateKeyParameters(ByteArray(32) { (it + 11).toByte() }, 0)

    fun revocations(iat: Long, ids: List<String>): String {
        val body = b64("""{"iat":$iat,"ids":[${ids.joinToString(",") { "\"$it\"" }}]}""")
        return "BLDR1.$body.${sign("BLDR1.$body")}"
    }
}
