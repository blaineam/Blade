# BouncyCastle is used only for Ed25519 verification; keep what it reaches reflectively.
-keep class org.bouncycastle.crypto.** { *; }
-dontwarn org.bouncycastle.**

# ONNX Runtime looks its Java classes up from native code.
-keep class ai.onnxruntime.** { *; }
