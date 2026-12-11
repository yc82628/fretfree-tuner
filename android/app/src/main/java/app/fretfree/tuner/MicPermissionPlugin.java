package app.fretfree.tuner;

import android.Manifest;
import android.content.Intent;
import android.net.Uri;
import android.provider.Settings;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;

/**
 * Lets the web app ask for the microphone up front and, if Android has stopped asking
 * ("Don't allow" / "Don't ask again"), open FretFree's settings page so it can be turned on.
 *
 * From JavaScript (no bundler needed):
 *   Capacitor.nativePromise('MicPermission', 'checkPermissions')   -> { microphone: 'granted' | 'prompt' | 'prompt-with-rationale' | 'denied' }
 *   Capacitor.nativePromise('MicPermission', 'requestPermissions') -> same, after showing Android's dialog
 *   Capacitor.nativePromise('MicPermission', 'openSettings')
 *
 * checkPermissions and requestPermissions come from Capacitor's Plugin base class, driven by the
 * permission alias declared here.
 */
@CapacitorPlugin(
    name = "MicPermission",
    permissions = { @Permission(strings = { Manifest.permission.RECORD_AUDIO }, alias = "microphone") }
)
public class MicPermissionPlugin extends Plugin {

    @PluginMethod
    public void openSettings(PluginCall call) {
        Intent intent = new Intent(
            Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
            Uri.fromParts("package", getContext().getPackageName(), null)
        );
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        getContext().startActivity(intent);
        call.resolve();
    }
}
