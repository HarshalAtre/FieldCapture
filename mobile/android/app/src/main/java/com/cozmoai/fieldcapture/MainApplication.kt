package com.cozmoai.fieldcapture

import android.app.Application
import android.util.Log
import com.facebook.react.PackageList
import com.facebook.react.ReactApplication
import com.facebook.react.ReactHost
import com.facebook.react.ReactNativeApplicationEntryPoint.loadReactNative
import com.facebook.react.defaults.DefaultReactHost.getDefaultReactHost
import com.meta.wearable.dat.core.Wearables

class MainApplication : Application(), ReactApplication {
    override val reactHost: ReactHost by lazy {
        getDefaultReactHost(
            context = applicationContext,
            packageList = PackageList(this).packages.apply { add(DatPackage()) },
        )
    }

    override fun onCreate() {
        super.onCreate()

        // React Native must initialize SoLoader and its merged-library mapping before DAT uses
        // SoLoader. Reversing this order makes React Native look for native libraries that are
        // intentionally merged into libreactnative.so.
        loadReactNative(this)

        Wearables.initialize(this)
            .onFailure { error, _ ->
                Log.e("FieldCapture", "DAT initialization failed: ${error.description}")
            }
    }
}
