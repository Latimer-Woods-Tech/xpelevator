package com.xpelevator.app

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import java.net.URI
import java.net.URLDecoder

object ExternalBrowserHelper {
    const val SIGN_IN_URL = "https://xpelevator.com/login?mobile=1"
    const val SIMULATE_URL = "https://xpelevator.com/simulate"
    const val PRIVACY_URL = "https://xpelevator.com/privacy"
    const val TERMS_URL = "https://xpelevator.com/terms"
    const val ACCOUNT_URL = "https://xpelevator.com/account"

    fun extractCallbackToken(rawUri: String?): String? {
        val input = rawUri?.trim().orEmpty()
        if (input.isEmpty()) return null
        val parsed = try {
            URI(input)
        } catch (_: Exception) {
            return null
        }
        if (!"xpelevator".equals(parsed.scheme, ignoreCase = true)) return null
        if (!"auth".equals(parsed.host, ignoreCase = true)) return null

        val query = parsed.rawQuery ?: parsed.rawFragment ?: return null
        for (pair in query.split("&")) {
            val parts = pair.split("=", limit = 2)
            if (parts.size == 2 && parts[0] == "token") {
                val decoded = URLDecoder.decode(parts[1], Charsets.UTF_8.name()).trim()
                if (decoded.isNotEmpty()) return decoded
            }
        }
        return null
    }

    fun selectExternalBrowserPackage(
        candidatePackages: List<String>,
        ownPackageName: String
    ): String? {
        return candidatePackages.firstOrNull { pkg ->
            pkg.isNotBlank() && pkg != ownPackageName
        }
    }

    fun openTrustedUrl(context: Context, rawUrl: String): Boolean {
        val trustedUri = XPElevatorApiClient.requireTrustedUrl(rawUrl)
        val viewIntent = Intent(Intent.ACTION_VIEW, Uri.parse(trustedUri.toString())).apply {
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }

        val pm = context.packageManager
        val candidates = pm.queryIntentActivities(viewIntent, PackageManager.MATCH_DEFAULT_ONLY)
            .mapNotNull { it.activityInfo?.packageName }

        val externalPackage = selectExternalBrowserPackage(candidates, context.packageName)
        if (externalPackage != null) {
            viewIntent.setPackage(externalPackage)
        } else {
            val resolvedPackage = viewIntent.resolveActivity(pm)?.packageName
            if (resolvedPackage == null || resolvedPackage == context.packageName) {
                return false
            }
        }

        return try {
            context.startActivity(viewIntent)
            true
        } catch (_: ActivityNotFoundException) {
            false
        }
    }
}
