package com.xpelevator.app

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri

object ExternalBrowserHelper {
    const val SIGN_IN_URL = "https://xpelevator.com/auth/signin"
    const val SIMULATE_URL = "https://xpelevator.com/simulate"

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
