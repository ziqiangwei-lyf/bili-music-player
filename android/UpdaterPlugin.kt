package com.robin.bilimusic.sync

import android.app.Activity
import android.content.Intent
import android.content.Context
import android.content.BroadcastReceiver
import android.content.IntentFilter
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.Proxy
import android.webkit.WebView
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.appcompat.app.AppCompatActivity
import android.app.PendingIntent
import android.content.pm.PackageInstaller
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import java.util.concurrent.Executors

@InvokeArg
class UpdateArgs { var action: String = "status"; var url: String = ""; var digest: String = "" }

@InvokeArg
class PlaybackArgs { var payload: String = "" }

@TauriPlugin
class UpdaterPlugin(private val activity: Activity) : Plugin(activity) {
    private val executor = Executors.newSingleThreadExecutor()
    private val player = PlaybackBridge(activity)
    @Command
    fun playback(invoke: Invoke) {
        player.dispatch(invoke, invoke.parseArgs(PlaybackArgs::class.java).payload)
    }
    @Volatile private var phase = "idle"
    @Volatile private var received = 0L
    @Volatile private var total = 0L
    @Volatile private var message = ""
    @Volatile private var activeConnection: HttpURLConnection? = null
    @Volatile private var reconnectGeneration = 0
    private val connectivity get() = activity.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
    private var networkCallback: ConnectivityManager.NetworkCallback? = null
    private var proxyReceiver: BroadcastReceiver? = null
    private fun reconnect() {
        if (phase == "downloading") {
            reconnectGeneration++
            message = "线路已切换，正在重新连接并续传"
            activeConnection?.let { connection -> Thread({ connection.disconnect() }, "qiyin-reconnect").start() }
        }
    }
    private fun networkLabel(): String {
        val caps = connectivity.getNetworkCapabilities(connectivity.activeNetwork) ?: return "网络不可用"
        return when {
            caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN) -> "VPN"
            caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) -> "Wi-Fi"
            caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) -> "移动网络"
            else -> "系统网络"
        }
    }
    override fun load(webView: WebView) {
        networkCallback = object : ConnectivityManager.NetworkCallback() {
            override fun onAvailable(network: Network) { reconnect() }
            override fun onLost(network: Network) { reconnect() }
        }.also { connectivity.registerDefaultNetworkCallback(it) }
        proxyReceiver = object : BroadcastReceiver() {
            override fun onReceive(context: Context?, intent: Intent?) { reconnect() }
        }.also {
            if (Build.VERSION.SDK_INT >= 33) activity.registerReceiver(it, IntentFilter(Proxy.PROXY_CHANGE_ACTION), Context.RECEIVER_NOT_EXPORTED)
            else @Suppress("DEPRECATION") activity.registerReceiver(it, IntentFilter(Proxy.PROXY_CHANGE_ACTION))
        }
    }
    override fun onDestroy(activity: AppCompatActivity) {
        player.release()
        networkCallback?.let { connectivity.unregisterNetworkCallback(it) }
        proxyReceiver?.let { activity.unregisterReceiver(it) }
    }
    private var waitingForPermission = false
    private val apk get() = File(activity.cacheDir, "updates/qiyin-update.apk")
    private fun result() = JSObject().apply {
        val saved = activity.getSharedPreferences("qiyin-install", Context.MODE_PRIVATE)
        put("phase", if (saved.getString("phase", "") == "error") "error" else phase)
        put("received", received); put("total", total)
        put("message", if (saved.getString("phase", "") == "error") saved.getString("message", "安装失败") else message)
        put("network", networkLabel())
    }
    @Command
    fun update(invoke: Invoke) {
        try {
            val args = invoke.parseArgs(UpdateArgs::class.java)
            when (args.action) {
                "download" -> {
                    require(Regex("https://gitee.com/zi-qiangwei/qiyin-releases/releases/download/v[0-9.]+/Qiyin_[0-9.]+_Android\\.apk").matches(args.url)) { "无效的更新地址" }
                    require(Regex("[a-fA-F0-9]{64}").matches(args.digest)) { "缺少安装包校验信息，请重新检查更新" }
                    if (phase != "downloading") {
                        activity.getSharedPreferences("qiyin-install", Context.MODE_PRIVATE).edit().clear().apply()
                        phase = "downloading"; received = 0; total = 0; message = ""
                        executor.execute { download(args.url, args.digest) }
                    }
                }
                "install" -> { require(phase == "ready" || phase == "permission" || phase == "installer") { "请先下载更新" }; install() }
                "reconnect" -> reconnect()
                "background" -> activity.moveTaskToBack(true)
                "status" -> {}
                else -> error("未知的更新操作")
            }
            invoke.resolve(result())
        } catch (e: Exception) { invoke.reject(e.message ?: "更新操作失败") }
    }
    private fun download(source: String, digest: String) {
        val partial = File(apk.parentFile, "$digest.part.apk")
        try {
            apk.parentFile!!.mkdirs()
            var completed = false
            var attempt = 0
            while (attempt < 3) {
                val generation = reconnectGeneration
                var connection: HttpURLConnection? = null
                try {
                    received = partial.takeIf { it.exists() }?.length() ?: 0L
                    val offset = received
                    var address = source
                    for (redirect in 0..6) {
                        val url = URL(address)
                        require(url.protocol == "https" && url.port in setOf(-1, 443) && url.userInfo == null && url.host in setOf("gitee.com", "foruda.gitee.com")) { "更新下载跳转异常" }
                        val request = url.openConnection() as HttpURLConnection
                        connection = request
                        activeConnection = request
                        request.useCaches = false
                        request.setRequestProperty("Connection", "close")
                        request.connectTimeout = 15000; request.readTimeout = 15000; request.instanceFollowRedirects = false
                        request.setRequestProperty("User-Agent", "Qiyin-Android-Updater")
                        request.setRequestProperty("Accept-Encoding", "identity")
                        if (offset > 0) request.setRequestProperty("Range", "bytes=$offset-")
                        val code = request.responseCode
                        if (code == 416 && offset > 0) {
                            partial.delete(); received = 0
                            throw java.io.IOException("正在重新确认下载文件")
                        }
                        if (code in 300..399) {
                            address = URL(url, request.getHeaderField("Location") ?: error("缺少下载跳转地址")).toString()
                            request.disconnect(); connection = null
                        } else {
                            require(code == 200 || code == 206) { "下载失败（HTTP $code）" }
                            break
                        }
                    }
                    val request = connection ?: error("下载跳转次数过多")
                    val resumed = request.responseCode == 206 && offset > 0
                    if (resumed) require(request.getHeaderField("Content-Range")?.startsWith("bytes $offset-") == true) { "断点续传响应异常" }
                    if (!resumed) received = 0
                    total = request.contentLengthLong.let { if (it > 0) it + received else 0L }
                    require(total <= 150L * 1024 * 1024) { "安装包大小异常" }
                    message = if (resumed) "正在继续下载" else ""
                    request.inputStream.use { input -> java.io.FileOutputStream(partial, resumed).use { output ->
                        val buffer = ByteArray(64 * 1024)
                        while (true) {
                            if (generation != reconnectGeneration) throw java.io.IOException("正在切换下载线路")
                            val size = input.read(buffer); if (size < 0) break
                            received += size
                            require(received <= 150L * 1024 * 1024) { "安装包大小异常" }
                            output.write(buffer, 0, size)
                        }
                    } }
                    require(total <= 0 || received == total) { "下载中断，正在重连" }
                    completed = true
                    break
                } catch (e: Exception) {
                    if (generation != reconnectGeneration) continue
                    if (attempt == 2 || e is IllegalArgumentException) throw e
                    attempt++
                    message = "网络中断，正在重连（$attempt/2）"
                    Thread.sleep(1500L * attempt)
                } finally { connection?.disconnect(); activeConnection = null }
            }
            require(completed) { "下载未完成，请重试" }
            val hash = MessageDigest.getInstance("SHA-256")
            partial.inputStream().use { input ->
                val buffer = ByteArray(64 * 1024)
                while (true) { val size = input.read(buffer); if (size < 0) break; hash.update(buffer, 0, size) }
            }
            val actual = hash.digest().joinToString("") { "%02x".format(it.toInt() and 255) }
            if (!actual.equals(digest, true)) { partial.delete(); error("安装包校验失败，请重新下载") }
            checkPackage(partial)
            if (apk.exists()) apk.delete()
            require(partial.renameTo(apk)) { "无法保存更新文件" }
            phase = "ready"; message = ""
        } catch (e: Exception) { phase = "error"; message = e.message ?: "下载失败，可切换网络后重试，已下载内容会保留" }
    }
    @Suppress("DEPRECATION")
    private fun checkPackage(file: File) {
        val pm = activity.packageManager
        val flags = if (Build.VERSION.SDK_INT >= 28) PackageManager.GET_SIGNING_CERTIFICATES else PackageManager.GET_SIGNATURES
        val next = pm.getPackageArchiveInfo(file.path, flags) ?: error("无法解析安装包")
        val current = pm.getPackageInfo(activity.packageName, flags)
        require(next.packageName == activity.packageName) { "更新包名不匹配" }
        val nextCode = if (Build.VERSION.SDK_INT >= 28) next.longVersionCode else next.versionCode.toLong()
        val currentCode = if (Build.VERSION.SDK_INT >= 28) current.longVersionCode else current.versionCode.toLong()
        require(nextCode > currentCode) { "此安装包不是更新的版本" }
        val nextSignatures = if (Build.VERSION.SDK_INT >= 28) next.signingInfo!!.apkContentsSigners else next.signatures!!
        val currentSignatures = if (Build.VERSION.SDK_INT >= 28) current.signingInfo!!.apkContentsSigners else current.signatures!!
        require(nextSignatures.size == currentSignatures.size && nextSignatures.all { n -> currentSignatures.any { it == n } }) { "安装包签名与当前应用不一致" }
    }
    private fun install() {
        if (Build.VERSION.SDK_INT >= 26 && !activity.packageManager.canRequestPackageInstalls()) {
            phase = "permission"; waitingForPermission = true
            activity.startActivity(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:${activity.packageName}")))
            return
        }
        waitingForPermission = false
        checkPackage(apk)
        val saved = activity.getSharedPreferences("qiyin-install", Context.MODE_PRIVATE)
        saved.edit().clear().apply()
        phase = "staging"
        executor.execute {
            var sessionId: Int? = null
            try {
                val installer = activity.packageManager.packageInstaller
                val params = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL).apply {
                    setAppPackageName(activity.packageName)
                    setSize(apk.length())
                    if (Build.VERSION.SDK_INT >= 31) setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_REQUIRED)
                }
                val id = installer.createSession(params)
                sessionId = id
                installer.openSession(id).use { session ->
                    session.openWrite("base.apk", 0, apk.length()).use { output ->
                        apk.inputStream().use { input -> input.copyTo(output, 64 * 1024) }
                        session.fsync(output)
                    }
                    val callback = Intent(activity, UpdateInstallReceiver::class.java)
                    val mutable = if (Build.VERSION.SDK_INT >= 31) PendingIntent.FLAG_MUTABLE else 0
                    val pending = PendingIntent.getBroadcast(activity, id, callback, PendingIntent.FLAG_UPDATE_CURRENT or mutable)
                    session.commit(pending.intentSender)
                }
                phase = "installer"
            } catch (e: Exception) {
                sessionId?.let { id -> try { activity.packageManager.packageInstaller.abandonSession(id) } catch (_: Exception) {} }
                phase = "error"; message = e.message ?: "无法创建系统安装会话"
                saved.edit().putString("phase", "error").putString("message", message).apply()
            }
        }
    }
    override fun onResume(activity: AppCompatActivity) {
        if (waitingForPermission && Build.VERSION.SDK_INT >= 26 && activity.packageManager.canRequestPackageInstalls()) {
            try { install() } catch (e: Exception) { phase = "error"; message = e.message ?: "无法打开安装界面" }
        }
    }
}
