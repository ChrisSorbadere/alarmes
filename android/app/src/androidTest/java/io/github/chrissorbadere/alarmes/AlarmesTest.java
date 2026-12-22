package io.github.chrissorbadere.alarmes;

import static org.junit.Assert.*;

import android.app.NotificationManager;
import android.content.Context;
import android.content.Intent;
import android.service.notification.StatusBarNotification;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import java.io.FileInputStream;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import java.util.TimeZone;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;

/** Essais sur un vrai Android (émulateur, workflow « Essais Android »). */
@RunWith(AndroidJUnit4.class)
public class AlarmesTest {
    private Context c;
    private TimeZone zone;

    private void sh(String cmd) throws Exception {
        try (FileInputStream in = new FileInputStream(InstrumentationRegistry.getInstrumentation().getUiAutomation().executeShellCommand(cmd).getFileDescriptor())) {
            byte[] b = new byte[4096];
            while (in.read(b) > 0) { }
        }
    }

    private JSONObject def(String id, String title, String level, String color) throws Exception {
        return new JSONObject().put("title", title).put("body", "Copies H3 et barème, casier de la vie scolaire.").put("color", color)
            .put("levelLabel", level).put("mode", "alarm").put("alarmId", id).put("durationMin", 1).put("repeats", 1)
            .put("contactPhone", "+34976000000").put("placeNavUrl", "https://www.google.com/maps").put("placeLabel", "Salle 216");
    }

    private JSONArray occ(int nid, String id, long at) {
        return new JSONArray().put(nid).put(id).put(at).put("").put("");
    }

    private void waitFor(java.util.concurrent.Callable<Boolean> cond, int sec) throws Exception {
        long end = System.currentTimeMillis() + sec * 1000L;
        while (System.currentTimeMillis() < end) {
            if (cond.call()) return;
            Thread.sleep(200);
        }
        fail("délai dépassé · journal : " + AlarmStore.prefs(c).getString(AlarmStore.KEY_LOG, ""));
    }

    private boolean notified(int id) {
        NotificationManager nm = (NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE);
        for (StatusBarNotification n : nm.getActiveNotifications()) if (n.getId() == id) return true;
        return false;
    }

    @Before
    public void avant() throws Exception {
        c = InstrumentationRegistry.getInstrumentation().getTargetContext();
        zone = TimeZone.getDefault();
        sh("pm grant " + c.getPackageName() + " android.permission.POST_NOTIFICATIONS");
        sh("appops set " + c.getPackageName() + " SYSTEM_ALERT_WINDOW allow");
        AlarmStore.setPlan(c, new JSONObject(), new JSONArray(), new HashSet<>());
    }

    @After
    public void apres() {
        TimeZone.setDefault(zone);
        c.startService(new Intent(c, AlarmService.class).setAction(AlarmService.ACTION_STOP));
    }

    @Test
    public void a_deuxAlarmesMemeHeure() throws Exception {
        long at = System.currentTimeMillis() + 4000;
        JSONObject defs = new JSONObject().put("a", def("a", "Demain : évaluation Rome, 6A", "Important", "#b35c00")).put("b", def("b", "Demain : évaluation Islam, 5B", "Urgent", "#d6311c"));
        AlarmStore.setPlan(c, defs, new JSONArray().put(occ(11, "a", at)).put(occ(12, "b", at)), new HashSet<>(java.util.Arrays.asList("a", "b")));
        waitFor(() -> AlarmStore.prefs(c).getString(AlarmStore.KEY_LOG, "").contains("les deux s'affichent ensemble"), 20);
        Thread.sleep(3000);
        sh("screencap -p /sdcard/deux.png");
        c.startService(new Intent(c, AlarmService.class).setAction(AlarmService.ACTION_STOP).putExtra("nid", AlarmService.ringingNid));
        waitFor(() -> notified(AlarmReceiver.NID_CATCH_UP) && AlarmService.ringingNid == 0, 10);
        // rattrapage : les deux repartent
        Intent r = new Intent(c, AlarmReceiver.class).setAction(AlarmStore.ACTION_SNOOZE).putExtra("nid", AlarmReceiver.NID_CATCH_UP);
        java.util.List<JSONObject> l = new java.util.ArrayList<>();
        l.add(defs.getJSONObject("a").put("nid", 11));
        l.add(defs.getJSONObject("b").put("nid", 12));
        c.sendBroadcast(r.putExtra("json", AlarmService.merge(l).toString()));
        waitFor(() -> AlarmStore.snoozes(c).length() == 2, 10);
        // une alarme supprimée ne doit plus sonner, même reportée
        AlarmStore.setPlan(c, new JSONObject(), new JSONArray(), Collections.singleton("a"));
        assertEquals(1, AlarmStore.snoozes(c).length());
        AlarmStore.setPlan(c, new JSONObject(), new JSONArray(), new HashSet<>());
        assertEquals(0, AlarmStore.snoozes(c).length());
    }

    @Test
    public void b_uneAlarme() throws Exception {
        AlarmStore.setPlan(c, new JSONObject().put("a", def("a", "Rendre les copies de 5B", "Urgent", "#d6311c")),
            new JSONArray().put(occ(21, "a", System.currentTimeMillis() + 3000)), Collections.singleton("a"));
        waitFor(() -> AlarmService.ringingNid == 21, 20);
        Thread.sleep(3000);
        assertTrue(AlarmStore.prefs(c).getString(AlarmStore.KEY_LOG, "").contains("Écran d'alarme affiché"));
        sh("screencap -p /sdcard/une.png");
        c.startService(new Intent(c, AlarmService.class).setAction(AlarmService.ACTION_SNOOZE).putExtra("nid", 21).putExtra("minutes", 5));
        waitFor(() -> AlarmStore.snoozes(c).length() == 1, 10);
        long at = AlarmStore.snoozes(c).getJSONObject(AlarmStore.snoozes(c).keys().next()).getLong("at");
        assertEquals(System.currentTimeMillis() + 300000, at, 10000);
        AlarmStore.setPlan(c, new JSONObject(), new JSONArray(), new HashSet<>());
    }

    @Test
    public void c_changementDeFuseau() throws Exception {
        TimeZone.setDefault(TimeZone.getTimeZone("Europe/Madrid"));
        long day = System.currentTimeMillis() + 5 * 86400000L;
        String ds = new java.text.SimpleDateFormat("yyyy-MM-dd", java.util.Locale.ROOT).format(new java.util.Date(day));
        java.util.Calendar cal = java.util.Calendar.getInstance();
        cal.setTimeInMillis(day);
        cal.set(java.util.Calendar.HOUR_OF_DAY, 7); cal.set(java.util.Calendar.MINUTE, 0); cal.set(java.util.Calendar.SECOND, 0); cal.set(java.util.Calendar.MILLISECOND, 0);
        long at = cal.getTimeInMillis();
        AlarmStore.setPlan(c, new JSONObject().put("a", def("a", "Se lever", "Normal", "#1c7a46")),
            new JSONArray().put(new JSONArray().put(31).put("a").put(at).put(ds).put("07:00")), Collections.singleton("a"));
        assertEquals(at, (long) (Long) AlarmStore.upcoming(AlarmStore.loadPlan(c)).get(0)[0]);
        TimeZone tz = TimeZone.getTimeZone("America/Martinique");
        TimeZone.setDefault(tz);
        long there = (Long) AlarmStore.upcoming(AlarmStore.loadPlan(c)).get(0)[0];
        java.util.Calendar l = java.util.Calendar.getInstance();
        l.setTimeInMillis(there);
        assertEquals(7, l.get(java.util.Calendar.HOUR_OF_DAY));
        assertEquals(TimeZone.getTimeZone("Europe/Madrid").getOffset(at) - tz.getOffset(at), there - at);
    }

    @Test
    public void d_programmeLong() throws Exception {
        JSONArray o = new JSONArray();
        long t = System.currentTimeMillis();
        for (int i = 0; i < 900; i++) o.put(occ(1000 + i, "a", t + (i == 0 ? 3000 : 86400000L + i * 3600000L)));
        int[] r = AlarmStore.setPlan(c, new JSONObject().put("a", def("a", "Longue série", "Info", "#1f62a8").put("mode", "notif")), o, Collections.singleton("a"));
        assertEquals(900, r[0]);
        assertEquals(0, r[1]);
        assertEquals(400, new JSONObject(AlarmStore.prefs(c).getString(AlarmStore.KEY_ARMED, "{}")).length());
        assertFalse(new JSONObject(AlarmStore.prefs(c).getString(AlarmStore.KEY_ARMED, "{}")).has("1400"));
        // la première sonne : la 401e est confiée à Android sans ouvrir l'appli
        waitFor(() -> new JSONObject(AlarmStore.prefs(c).getString(AlarmStore.KEY_ARMED, "{}")).has("1400"), 20);
    }

    /** Laisse une alarme et un report en place : le script redémarre ensuite le téléphone verrouillé. */
    @Test
    public void z_avantRedemarrage() throws Exception {
        long t = System.currentTimeMillis();
        AlarmStore.setPlan(c, new JSONObject().put("a", def("a", "Après redémarrage", "Urgent", "#d6311c")), new JSONArray().put(occ(41, "a", t + 300000)), Collections.singleton("a"));
        AlarmReceiver.snooze(c, 42, def("a", "Report gardé", "Info", "#1f62a8"), 0, 60);
        Thread.sleep(1500);
    }
}
