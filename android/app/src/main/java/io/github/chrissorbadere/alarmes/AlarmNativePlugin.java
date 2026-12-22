package io.github.chrissorbadere.alarmes;

import android.Manifest;
import android.app.NotificationManager;
import android.content.ContentUris;
import android.content.Context;
import android.content.Intent;
import android.database.Cursor;
import android.media.MediaPlayer;
import android.media.Ringtone;
import android.media.RingtoneManager;
import android.os.Handler;
import android.os.Looper;
import android.provider.CalendarContract;
import android.provider.OpenableColumns;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import android.util.Base64;
import java.io.File;
import java.io.FileOutputStream;
import android.content.ContentValues;
import android.os.Environment;
import android.provider.MediaStore;
import java.util.HashSet;
import java.util.Set;
import android.net.Uri;
import android.os.Build;
import android.os.PowerManager;
import android.provider.ContactsContract;
import android.provider.Settings;
import androidx.activity.result.ActivityResult;
import androidx.core.app.NotificationManagerCompat;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import org.json.JSONArray;
import org.json.JSONObject;

@CapacitorPlugin(
    name = "AlarmNative",
    permissions = {
        @Permission(strings = { Manifest.permission.POST_NOTIFICATIONS }, alias = "notifications"),
        @Permission(strings = { Manifest.permission.READ_CALENDAR }, alias = "calendar")
    }
)
public class AlarmNativePlugin extends Plugin {
    private String pendingOpen = null;
    private MediaPlayer previewPlayer = null;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final Runnable stopPreviewTask = this::releasePreview;

    @Override
    public void load() {
        AlarmStore.ensureChannels(getContext());
        AlarmStore.logExits(getContext());
        Intent i = getActivity().getIntent();
        if (i != null) pendingOpen = i.getStringExtra("openAlarm");
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        super.handleOnNewIntent(intent);
        String id = intent.getStringExtra("openAlarm");
        if (id != null) {
            JSObject r = new JSObject();
            r.put("alarmId", id);
            notifyListeners("openAlarm", r, true);
        }
    }

    @PluginMethod
    public void getLaunchAlarm(PluginCall call) {
        JSObject r = new JSObject();
        r.put("alarmId", pendingOpen);
        pendingOpen = null;
        call.resolve(r);
    }

    /** Programme complet (environ 400 jours) : Android reçoit les prochaines sonneries, la suite est ajoutée au fil de l'eau. */
    @PluginMethod
    public void setPlan(PluginCall call) {
        Context c = getContext();
        Integer snooze = call.getInt("snoozeMin", 10);
        AlarmStore.prefs(c).edit().putInt(AlarmStore.KEY_SNOOZE, snooze == null ? 10 : snooze).apply();
        int[] n;
        try {
            Set<String> alive = new HashSet<>();
            JSArray al = call.getArray("alive", new JSArray());
            for (int i = 0; i < al.length(); i++) alive.add(al.getString(i));
            n = AlarmStore.setPlan(c, call.getObject("defs", new JSObject()), call.getArray("occ", new JSArray()), alive);
        } catch (Exception e) {
            call.reject("Programmation impossible : " + e.getMessage());
            return;
        }
        JSONObject plan = AlarmStore.loadPlan(c);
        Object[] next = AlarmStore.next(c, AlarmStore.upcoming(plan), plan);
        AlarmStore.log(c, "Programmation : " + n[0] + " alarme(s) · prochaine " + (next == null ? "aucune" : AlarmStore.hm((Long) next[0]) + " « " + next[1] + " »"));
        KeepAliveService.start(c, null);
        JSObject r = new JSObject();
        r.put("scheduled", n[0]);
        r.put("failed", n[1]);
        call.resolve(r);
    }

    /** Journal + alarmes reçues + prochaine alarme connue d'Android (pour repérer les alarmes perdues ou manquées). */
    @PluginMethod
    public void diag(PluginCall call) {
        Context c = getContext();
        android.content.SharedPreferences p = AlarmStore.prefs(c);
        JSObject r = new JSObject();
        r.put("log", p.getString(AlarmStore.KEY_LOG, "[]"));
        r.put("fired", p.getString(AlarmStore.KEY_FIRED, "{}"));
        r.put("since", p.getLong(AlarmStore.KEY_SINCE, 0));
        r.put("stored", AlarmStore.upcoming(AlarmStore.loadPlan(c)).size());
        long nextAt = 0;
        boolean ours = false;
        try {
            android.app.AlarmManager am = (android.app.AlarmManager) c.getSystemService(Context.ALARM_SERVICE);
            android.app.AlarmManager.AlarmClockInfo info = am.getNextAlarmClock();
            if (info != null) {
                nextAt = info.getTriggerTime();
                android.app.PendingIntent si = info.getShowIntent();
                ours = si != null && c.getPackageName().equals(si.getCreatorPackage());
            }
        } catch (Exception ignored) {}
        r.put("nextAt", nextAt);
        r.put("nextOurs", ours);
        r.put("state", AlarmStore.sysState(c));
        r.put("bgRestricted", AlarmStore.bgRestricted(c));
        call.resolve(r);
    }

    @PluginMethod
    public void keepAlive(PluginCall call) {
        Boolean on = call.getBoolean("on");
        if (on != null && on != KeepAliveService.enabled(getContext())) {
            KeepAliveService.setEnabled(getContext(), on);
            AlarmStore.log(getContext(), "Garde des alarmes " + (on ? "activée" : "désactivée"));
        } else if (on != null && on) {
            KeepAliveService.start(getContext(), null);
        }
        JSObject r = new JSObject();
        r.put("on", KeepAliveService.enabled(getContext()));
        call.resolve(r);
    }

    @PluginMethod
    public void clockBackup(PluginCall call) {
        long at = call.getData().optLong("at", 0);
        JSObject r = new JSObject();
        r.put("created", at > System.currentTimeMillis() && AlarmStore.clockBackup(getContext(), at, call.getString("label", "Secours")));
        call.resolve(r);
    }

    @PluginMethod
    public void addLog(PluginCall call) {
        AlarmStore.log(getContext(), call.getString("msg", ""));
        call.resolve();
    }

    @PluginMethod
    public void clearLog(PluginCall call) {
        AlarmStore.prefs(getContext()).edit().remove(AlarmStore.KEY_LOG).apply();
        call.resolve();
    }

    @PluginMethod
    public void test(PluginCall call) {
        int seconds = call.getInt("seconds", 5);
        JSObject a = new JSObject();
        a.put("nid", 1899999999);
        a.put("title", call.getString("title", "Test d'alarme"));
        a.put("body", call.getString("body", "Si tu vois cet écran, les alarmes fonctionnent."));
        a.put("color", call.getString("color", "#dc2626"));
        a.put("levelLabel", call.getString("levelLabel", "Test"));
        a.put("mode", call.getString("mode", "alarm"));
        a.put("soundUri", call.getString("soundUri", ""));
        a.put("durationMin", call.getInt("durationMin", 1));
        a.put("repeats", call.getInt("repeats", 0));
        a.put("fadeSec", call.getInt("fadeSec", 0));
        a.put("maxVol", call.getBoolean("maxVol", false));
        a.put("ringIndex", 0);
        a.put("alarmId", call.getString("alarmId", ""));
        a.put("photoCount", call.getInt("photoCount", 0));
        a.put("contactName", call.getString("contactName", ""));
        a.put("contactPhone", call.getString("contactPhone", ""));
        a.put("placeLabel", call.getString("placeLabel", ""));
        a.put("placeNavUrl", call.getString("placeNavUrl", ""));
        long at = System.currentTimeMillis() + seconds * 1000L;
        a.put("at", at);
        try {
            AlarmStore.scheduleOne(getContext(), 1899999999, at, new JSONObject(a.toString()));
        } catch (Exception e) {
            call.reject(e.getMessage());
            return;
        }
        call.resolve();
    }

    @PluginMethod
    public void status(PluginCall call) {
        Context c = getContext();
        JSObject r = new JSObject();
        r.put("sdk", Build.VERSION.SDK_INT);
        r.put("exact", AlarmStore.canExact(c));
        boolean fsi = true;
        if (Build.VERSION.SDK_INT >= 34) {
            NotificationManager nm = (NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE);
            fsi = nm.canUseFullScreenIntent();
        }
        r.put("fullScreen", fsi);
        r.put("notifications", NotificationManagerCompat.from(c).areNotificationsEnabled());
        boolean battery = true;
        if (Build.VERSION.SDK_INT >= 23) {
            PowerManager pm = (PowerManager) c.getSystemService(Context.POWER_SERVICE);
            battery = pm.isIgnoringBatteryOptimizations(c.getPackageName());
        }
        r.put("batteryFree", battery);
        r.put("scheduled", AlarmStore.upcoming(AlarmStore.loadPlan(c)).size());
        r.put("overlay", Build.VERSION.SDK_INT < 23 || Settings.canDrawOverlays(c));
        r.put("bgFree", !AlarmStore.bgRestricted(c));
        call.resolve(r);
    }

    @PluginMethod
    public void requestNotifications(PluginCall call) {
        if (Build.VERSION.SDK_INT < 33 || getPermissionState("notifications") == PermissionState.GRANTED) {
            JSObject r = new JSObject();
            r.put("granted", NotificationManagerCompat.from(getContext()).areNotificationsEnabled());
            call.resolve(r);
            return;
        }
        requestPermissionForAlias("notifications", call, "notifCallback");
    }

    @PermissionCallback
    private void notifCallback(PluginCall call) {
        JSObject r = new JSObject();
        r.put("granted", getPermissionState("notifications") == PermissionState.GRANTED);
        call.resolve(r);
    }

    private void launch(Intent i, PluginCall call) {
        try {
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(i);
            call.resolve();
        } catch (Exception e) {
            try {
                Intent app = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + getContext().getPackageName()));
                app.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(app);
                call.resolve();
            } catch (Exception e2) {
                call.reject("Réglage introuvable");
            }
        }
    }

    @PluginMethod
    public void openSettings(PluginCall call) {
        String which = call.getString("which", "app");
        String pkg = getContext().getPackageName();
        Intent i;
        switch (which) {
            case "exact":
                i = Build.VERSION.SDK_INT >= 31
                    ? new Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM, Uri.parse("package:" + pkg))
                    : new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + pkg));
                break;
            case "fullScreen":
                i = Build.VERSION.SDK_INT >= 34
                    ? new Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT, Uri.parse("package:" + pkg))
                    : new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + pkg));
                break;
            case "notifications":
                if (Build.VERSION.SDK_INT >= 26) {
                    i = new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS);
                    i.putExtra(Settings.EXTRA_APP_PACKAGE, pkg);
                } else {
                    i = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + pkg));
                }
                break;
            case "overlay":
                i = new Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:" + pkg));
                break;
            case "battery":
                i = new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:" + pkg));
                break;
            default:
                i = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + pkg));
        }
        launch(i, call);
    }

    @PluginMethod
    public void pickContact(PluginCall call) {
        Intent i = new Intent(Intent.ACTION_PICK, ContactsContract.CommonDataKinds.Phone.CONTENT_URI);
        startActivityForResult(call, i, "contactResult");
    }

    @ActivityCallback
    private void contactResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        JSObject r = new JSObject();
        if (result.getResultCode() != android.app.Activity.RESULT_OK || result.getData() == null || result.getData().getData() == null) {
            r.put("cancelled", true);
            call.resolve(r);
            return;
        }
        Uri uri = result.getData().getData();
        String[] proj = {
            ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME,
            ContactsContract.CommonDataKinds.Phone.NUMBER
        };
        try (Cursor cur = getContext().getContentResolver().query(uri, proj, null, null, null)) {
            if (cur != null && cur.moveToFirst()) {
                r.put("name", cur.getString(0));
                r.put("phone", cur.getString(1));
            }
        } catch (Exception e) {
            call.reject("Lecture du contact impossible : " + e.getMessage());
            return;
        }
        call.resolve(r);
    }

    // ---------- Choix du son ----------

    @PluginMethod
    public void pickSystemSound(PluginCall call) {
        Intent i = new Intent(RingtoneManager.ACTION_RINGTONE_PICKER);
        i.putExtra(RingtoneManager.EXTRA_RINGTONE_TYPE, RingtoneManager.TYPE_ALL);
        i.putExtra(RingtoneManager.EXTRA_RINGTONE_TITLE, "Son de l'alarme");
        i.putExtra(RingtoneManager.EXTRA_RINGTONE_SHOW_DEFAULT, true);
        i.putExtra(RingtoneManager.EXTRA_RINGTONE_SHOW_SILENT, false);
        i.putExtra(RingtoneManager.EXTRA_RINGTONE_DEFAULT_URI, RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM));
        String cur = call.getString("current", "");
        if (cur != null && !cur.isEmpty()) i.putExtra(RingtoneManager.EXTRA_RINGTONE_EXISTING_URI, Uri.parse(cur));
        try {
            startActivityForResult(call, i, "systemSoundResult");
        } catch (Exception e) {
            call.reject("Sélecteur de sonneries indisponible");
        }
    }

    @SuppressWarnings("deprecation")
    @ActivityCallback
    private void systemSoundResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        JSObject r = new JSObject();
        Intent data = result.getData();
        Uri uri = data != null ? (Uri) data.getParcelableExtra(RingtoneManager.EXTRA_RINGTONE_PICKED_URI) : null;
        if (result.getResultCode() != android.app.Activity.RESULT_OK || uri == null) {
            r.put("cancelled", true);
            call.resolve(r);
            return;
        }
        String name = "Son du téléphone";
        try {
            Ringtone rt = RingtoneManager.getRingtone(getContext(), uri);
            if (rt != null) name = rt.getTitle(getContext());
        } catch (Exception ignored) {}
        r.put("uri", uri.toString());
        r.put("name", name);
        call.resolve(r);
    }

    @PluginMethod
    public void pickFileSound(PluginCall call) {
        Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        i.addCategory(Intent.CATEGORY_OPENABLE);
        i.setType("audio/*");
        i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION);
        try {
            startActivityForResult(call, i, "fileSoundResult");
        } catch (Exception e) {
            call.reject("Sélecteur de fichiers indisponible");
        }
    }

    @ActivityCallback
    private void fileSoundResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        JSObject r = new JSObject();
        Intent data = result.getData();
        Uri uri = data != null ? data.getData() : null;
        if (result.getResultCode() != android.app.Activity.RESULT_OK || uri == null) {
            r.put("cancelled", true);
            call.resolve(r);
            return;
        }
        try {
            getContext().getContentResolver().takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION);
        } catch (Exception ignored) {}
        String name = "Fichier audio";
        try (Cursor cur = getContext().getContentResolver().query(uri, new String[] { OpenableColumns.DISPLAY_NAME }, null, null, null)) {
            if (cur != null && cur.moveToFirst() && cur.getString(0) != null) name = cur.getString(0).replaceAll("\\.[^.]+$", "");
        } catch (Exception ignored) {}
        r.put("uri", uri.toString());
        r.put("name", name);
        call.resolve(r);
    }

    @PluginMethod
    public void previewSound(PluginCall call) {
        releasePreview();
        previewPlayer = AlarmService.createPlayer(getContext(), call.getString("uri", ""), false);
        if (previewPlayer == null) {
            call.reject("Son illisible");
            return;
        }
        previewPlayer.setOnCompletionListener(mp -> releasePreview());
        previewPlayer.start();
        handler.postDelayed(stopPreviewTask, 10000);
        call.resolve();
    }

    @PluginMethod
    public void stopPreview(PluginCall call) {
        releasePreview();
        call.resolve();
    }

    private void releasePreview() {
        handler.removeCallbacks(stopPreviewTask);
        if (previewPlayer != null) {
            try {
                previewPlayer.stop();
            } catch (Exception ignored) {}
            try {
                previewPlayer.release();
            } catch (Exception ignored) {}
            previewPlayer = null;
        }
    }

    // ---------- Photos jointes (copiées pour l'écran de sonnerie) ----------

    static String safeId(String id) {
        return id == null ? "x" : id.replaceAll("[^A-Za-z0-9_-]", "_");
    }

    private File photoDir() {
        File d = new File(getContext().getFilesDir(), "photos");
        if (!d.exists()) d.mkdirs();
        return d;
    }

    @PluginMethod
    public void setPhotos(PluginCall call) {
        String id = safeId(call.getString("id", ""));
        JSArray arr = call.getArray("photos", new JSArray());
        File dir = photoDir();
        File[] old = dir.listFiles();
        if (old != null) for (File f : old) if (f.getName().startsWith(id + "_")) f.delete();
        int n = 0;
        try {
            for (int i = 0; i < arr.length(); i++) {
                String s = arr.getString(i);
                int comma = s.indexOf(',');
                byte[] bytes = Base64.decode(comma >= 0 ? s.substring(comma + 1) : s, Base64.DEFAULT);
                try (FileOutputStream out = new FileOutputStream(new File(dir, id + "_" + n + ".jpg"))) {
                    out.write(bytes);
                }
                n++;
            }
        } catch (Exception e) {
            call.reject("Copie des photos impossible : " + e.getMessage());
            return;
        }
        JSObject r = new JSObject();
        r.put("count", n);
        call.resolve(r);
    }

    @PluginMethod
    public void prunePhotos(PluginCall call) {
        JSArray arr = call.getArray("keep", new JSArray());
        Set<String> keep = new HashSet<>();
        try {
            for (int i = 0; i < arr.length(); i++) keep.add(safeId(arr.getString(i)));
        } catch (Exception ignored) {}
        File[] files = photoDir().listFiles();
        int removed = 0;
        if (files != null) {
            for (File f : files) {
                String name = f.getName();
                int us = name.lastIndexOf('_');
                String owner = us > 0 ? name.substring(0, us) : name;
                if (!keep.contains(owner) && f.delete()) removed++;
            }
        }
        JSObject r = new JSObject();
        r.put("removed", removed);
        call.resolve(r);
    }

    // ---------- Sauvegarde dans un fichier choisi ----------

    @PluginMethod
    public void saveFile(PluginCall call) {
        Intent i = new Intent(Intent.ACTION_CREATE_DOCUMENT);
        i.addCategory(Intent.CATEGORY_OPENABLE);
        i.setType(call.getString("mime", "application/json"));
        i.putExtra(Intent.EXTRA_TITLE, call.getString("name", "alarmes.json"));
        try {
            startActivityForResult(call, i, "saveFileResult");
        } catch (Exception e) {
            call.reject("Enregistrement impossible");
        }
    }

    @ActivityCallback
    private void saveFileResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        JSObject r = new JSObject();
        Intent data = result.getData();
        Uri uri = data != null ? data.getData() : null;
        if (result.getResultCode() != android.app.Activity.RESULT_OK || uri == null) {
            r.put("cancelled", true);
            call.resolve(r);
            return;
        }
        byte[] bytes = call.getString("content", "").getBytes(StandardCharsets.UTF_8);
        boolean ok = false;
        String err = "";
        for (String mode : new String[] { "wt", "w" }) {
            try (OutputStream out = getContext().getContentResolver().openOutputStream(uri, mode)) {
                if (out == null) throw new Exception("flux indisponible");
                out.write(bytes);
                ok = true;
                break;
            } catch (Exception e) {
                err = e.getMessage();
            }
        }
        if (!ok) {
            call.reject("Écriture impossible : " + err);
            return;
        }
        String name = "fichier";
        try (Cursor cur = getContext().getContentResolver().query(uri, new String[] { OpenableColumns.DISPLAY_NAME }, null, null, null)) {
            if (cur != null && cur.moveToFirst() && cur.getString(0) != null) name = cur.getString(0);
        } catch (Exception ignored) {}
        r.put("name", name);
        call.resolve(r);
    }

    // ---------- Agenda du téléphone (comptes Google synchronisés) ----------

    private static final String[] INSTANCE_COLS = new String[] {
        CalendarContract.Instances.EVENT_ID,
        CalendarContract.Instances.BEGIN,
        CalendarContract.Instances.END,
        CalendarContract.Instances.TITLE,
        CalendarContract.Instances.EVENT_LOCATION,
        CalendarContract.Instances.DESCRIPTION,
        CalendarContract.Instances.ALL_DAY,
        CalendarContract.Instances.CALENDAR_DISPLAY_NAME,
        CalendarContract.Instances.DISPLAY_COLOR,
    };

    private boolean calendarAllowed() {
        return getPermissionState("calendar") == PermissionState.GRANTED;
    }

    private JSArray queryInstances(long from, long to, String selection, String[] args, int limit) {
        JSArray out = new JSArray();
        Uri.Builder b = CalendarContract.Instances.CONTENT_URI.buildUpon();
        ContentUris.appendId(b, from);
        ContentUris.appendId(b, to);
        try (Cursor c = getContext().getContentResolver().query(b.build(), INSTANCE_COLS, selection, args, CalendarContract.Instances.BEGIN + " ASC")) {
            if (c == null) return out;
            int n = 0;
            while (c.moveToNext() && n < limit) {
                JSObject e = new JSObject();
                e.put("id", String.valueOf(c.getLong(0)));
                e.put("begin", c.getLong(1));
                e.put("end", c.getLong(2));
                e.put("title", c.getString(3) == null ? "" : c.getString(3));
                e.put("location", c.getString(4) == null ? "" : c.getString(4));
                e.put("description", c.getString(5) == null ? "" : c.getString(5));
                e.put("allDay", c.getInt(6) == 1);
                e.put("calendar", c.getString(7) == null ? "" : c.getString(7));
                e.put("color", String.format("#%06X", 0xFFFFFF & c.getInt(8)));
                out.put(e);
                n++;
            }
        }
        return out;
    }

    @PluginMethod
    public void listEvents(PluginCall call) {
        if (!calendarAllowed()) {
            requestPermissionForAlias("calendar", call, "calendarPermCallback");
            return;
        }
        doListEvents(call);
    }

    @PermissionCallback
    private void calendarPermCallback(PluginCall call) {
        if (!calendarAllowed()) {
            call.reject("Accès à l'agenda refusé");
            return;
        }
        doListEvents(call);
    }

    private void doListEvents(PluginCall call) {
        int days = call.getInt("days", 90);
        long now = System.currentTimeMillis();
        try {
            JSObject r = new JSObject();
            r.put("events", queryInstances(now - 3600000L, now + days * 86400000L, null, null, 600));
            call.resolve(r);
        } catch (Exception e) {
            call.reject("Lecture de l'agenda impossible : " + e.getMessage());
        }
    }

    /** Retrouve les occurrences à venir des événements liés (pour suivre leurs déplacements). */
    @PluginMethod
    public void findEvents(PluginCall call) {
        JSObject r = new JSObject();
        if (!calendarAllowed()) {
            r.put("allowed", false);
            r.put("events", new JSArray());
            call.resolve(r);
            return;
        }
        JSArray ids = call.getArray("ids", new JSArray());
        StringBuilder sel = new StringBuilder();
        java.util.List<String> args = new java.util.ArrayList<>();
        try {
            for (int i = 0; i < ids.length(); i++) {
                sel.append(sel.length() == 0 ? "" : ",").append("?");
                args.add(ids.getString(i));
            }
        } catch (Exception ignored) {}
        if (args.isEmpty()) {
            r.put("allowed", true);
            r.put("events", new JSArray());
            call.resolve(r);
            return;
        }
        long now = System.currentTimeMillis();
        try {
            r.put("allowed", true);
            r.put("events", queryInstances(now - 2 * 86400000L, now + 400 * 86400000L,
                CalendarContract.Instances.EVENT_ID + " IN (" + sel + ")", args.toArray(new String[0]), 2000));
            call.resolve(r);
        } catch (Exception e) {
            call.reject("Lecture de l'agenda impossible : " + e.getMessage());
        }
    }

    @PluginMethod
    public void openEvent(PluginCall call) {
        String id = call.getString("id", "");
        try {
            Uri uri = ContentUris.withAppendedId(CalendarContract.Events.CONTENT_URI, Long.parseLong(id));
            Intent i = new Intent(Intent.ACTION_VIEW, uri);
            Long b = call.getLong("begin");
            Long e = call.getLong("end");
            if (b != null) i.putExtra(CalendarContract.EXTRA_EVENT_BEGIN_TIME, (long) b);
            if (e != null) i.putExtra(CalendarContract.EXTRA_EVENT_END_TIME, (long) e);
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(i);
            call.resolve();
        } catch (Exception ex) {
            call.reject("Impossible d'ouvrir l'événement");
        }
    }

    // ---------- Sauvegarde directe dans Téléchargements/Alarmes ----------

    @PluginMethod
    public void saveToDownloads(PluginCall call) {
        String name = call.getString("name", "alarmes-sauvegarde.json");
        String content = call.getString("content", "");
        if (Build.VERSION.SDK_INT < 29) {
            call.reject("Android trop ancien pour l'enregistrement direct");
            return;
        }
        try {
            ContentValues v = new ContentValues();
            v.put(MediaStore.MediaColumns.DISPLAY_NAME, name);
            v.put(MediaStore.MediaColumns.MIME_TYPE, "application/json");
            v.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/Alarmes");
            Uri uri = getContext().getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v);
            if (uri == null) throw new Exception("création refusée");
            try (OutputStream out = getContext().getContentResolver().openOutputStream(uri, "w")) {
                if (out == null) throw new Exception("flux indisponible");
                out.write(content.getBytes(StandardCharsets.UTF_8));
            }
            String finalName = name;
            try (Cursor cur = getContext().getContentResolver().query(uri, new String[] { MediaStore.MediaColumns.DISPLAY_NAME }, null, null, null)) {
                if (cur != null && cur.moveToFirst() && cur.getString(0) != null) finalName = cur.getString(0);
            } catch (Exception ignored) {}
            String prefix = call.getString("prune", "");
            if (prefix != null && !prefix.isEmpty()) pruneDownloads(prefix, 8);
            JSObject r = new JSObject();
            r.put("uri", uri.toString());
            r.put("name", finalName);
            r.put("folder", "Téléchargements/Alarmes");
            call.resolve(r);
        } catch (Exception e) {
            call.reject("Enregistrement impossible : " + e.getMessage());
        }
    }

    /** Sauvegardes automatiques : ne garde que les plus récentes (l'appli ne voit que ses propres fichiers). */
    private void pruneDownloads(String prefix, int keep) {
        if (Build.VERSION.SDK_INT < 29) return;
        try (Cursor cur = getContext().getContentResolver().query(MediaStore.Downloads.EXTERNAL_CONTENT_URI,
            new String[] { MediaStore.MediaColumns._ID }, MediaStore.MediaColumns.DISPLAY_NAME + " LIKE ?", new String[] { prefix + "%" },
            MediaStore.MediaColumns.DATE_ADDED + " DESC")) {
            int i = 0;
            while (cur != null && cur.moveToNext()) {
                if (i++ >= keep) getContext().getContentResolver().delete(ContentUris.withAppendedId(MediaStore.Downloads.EXTERNAL_CONTENT_URI, cur.getLong(0)), null, null);
            }
        } catch (Exception ignored) {}
    }

    /** Ouvre le menu de partage Android (Drive, Gmail, WhatsApp…) pour un fichier. */
    @PluginMethod
    public void shareFile(PluginCall call) {
        String u = call.getString("uri", "");
        try {
            Intent send = new Intent(Intent.ACTION_SEND);
            send.setType(call.getString("mime", "application/json"));
            send.putExtra(Intent.EXTRA_STREAM, Uri.parse(u));
            send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            Intent chooser = Intent.createChooser(send, call.getString("title", "Envoyer la sauvegarde"));
            chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_GRANT_READ_URI_PERMISSION);
            getContext().startActivity(chooser);
            call.resolve();
        } catch (Exception e) {
            call.reject("Partage impossible : " + e.getMessage());
        }
    }

    // ---------- Mise à jour intégrée ----------

    @PluginMethod
    public void appInfo(PluginCall call) {
        JSObject r = new JSObject();
        try {
            android.content.pm.PackageInfo pi = getContext().getPackageManager().getPackageInfo(getContext().getPackageName(), 0);
            long code = Build.VERSION.SDK_INT >= 28 ? pi.getLongVersionCode() : pi.versionCode;
            r.put("versionCode", code);
            r.put("versionName", pi.versionName);
        } catch (Exception e) {
            r.put("versionCode", 0);
        }
        r.put("canInstall", Build.VERSION.SDK_INT < 26 || getContext().getPackageManager().canRequestPackageInstalls());
        call.resolve(r);
    }

    @PluginMethod
    public void downloadAndInstall(PluginCall call) {
        if (Build.VERSION.SDK_INT >= 26 && !getContext().getPackageManager().canRequestPackageInstalls()) {
            try {
                Intent i = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + getContext().getPackageName()));
                i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(i);
            } catch (Exception ignored) {}
            call.reject("Autorise d'abord l'installation d'applis pour Alarmes, puis réessaie.", "NEED_PERMISSION");
            return;
        }
        final String url = call.getString("url", "");
        final String name = call.getString("name", "Alarmes-maj.apk").replaceAll("[^A-Za-z0-9._-]", "_");
        new Thread(() -> {
            java.net.HttpURLConnection con = null;
            try {
                File dir = new File(getContext().getCacheDir(), "maj");
                if (!dir.exists()) dir.mkdirs();
                File[] old = dir.listFiles();
                if (old != null) for (File f : old) f.delete();
                File out = new File(dir, name);
                String u = url;
                int hops = 0;
                while (true) {
                    con = (java.net.HttpURLConnection) new java.net.URL(u).openConnection();
                    con.setInstanceFollowRedirects(false);
                    con.setConnectTimeout(20000);
                    con.setReadTimeout(30000);
                    int code = con.getResponseCode();
                    if (code >= 300 && code < 400 && hops < 6) {
                        u = new java.net.URL(new java.net.URL(u), con.getHeaderField("Location")).toString();
                        con.disconnect();
                        hops++;
                        continue;
                    }
                    if (code != 200) throw new Exception("HTTP " + code);
                    break;
                }
                long total = con.getContentLengthLong();
                long done = 0;
                int lastPct = -1;
                try (java.io.InputStream in = con.getInputStream(); FileOutputStream fo = new FileOutputStream(out)) {
                    byte[] buf = new byte[65536];
                    int n;
                    while ((n = in.read(buf)) > 0) {
                        fo.write(buf, 0, n);
                        done += n;
                        int pct = total > 0 ? (int) (done * 100 / total) : -1;
                        if (pct != lastPct && pct % 5 == 0) {
                            lastPct = pct;
                            JSObject p = new JSObject();
                            p.put("percent", pct);
                            notifyListeners("updateProgress", p);
                        }
                    }
                }
                Uri apk = androidx.core.content.FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", out);
                Intent i = new Intent(Intent.ACTION_VIEW);
                i.setDataAndType(apk, "application/vnd.android.package-archive");
                i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(i);
                call.resolve();
            } catch (Exception e) {
                call.reject("Téléchargement impossible : " + e.getMessage());
            } finally {
                if (con != null) con.disconnect();
            }
        }).start();
    }
}
