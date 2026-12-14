package com.robin.bilimusic.sync

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInstaller
import android.os.Build

class UpdateInstallReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val state = context.getSharedPreferences("qiyin-install", Context.MODE_PRIVATE)
        val status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE)
        when (status) {
            PackageInstaller.STATUS_PENDING_USER_ACTION -> {
                @Suppress("DEPRECATION")
                val confirm = if (Build.VERSION.SDK_INT >= 33) intent.getParcelableExtra(Intent.EXTRA_INTENT, Intent::class.java) else intent.getParcelableExtra<Intent>(Intent.EXTRA_INTENT)
                if (confirm == null) {
                    state.edit().putString("phase", "error").putString("message", "系统未提供安装确认页面").apply()
                    return
                }
                try {
                    state.edit().putString("phase", "installer").apply()
                    context.startActivity(confirm.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                } catch (e: Exception) { state.edit().putString("phase", "error").putString("message", e.message ?: "无法打开安装确认页面").apply() }
            }
            PackageInstaller.STATUS_SUCCESS -> state.edit().putString("phase", "installed").remove("message").apply()
            else -> {
                val detail = intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE) ?: "安装未完成"
                state.edit().putString("phase", "error").putString("message", "系统安装失败（$status）：$detail").apply()
            }
        }
    }
}
