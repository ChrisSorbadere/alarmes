package io.github.chrissorbadere.alarmes;

import android.app.Notification;
import android.app.NotificationManager;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.media.AudioAttributes;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.media.MediaPlayer;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.os.VibrationEffect;
import android.provider.Settings;
import android.os.Vibrator;
import android.util.Log;
import org.json.JSONObject;

/**
 * Service au premier plan qui fait sonner une alarme :
 * joue le son choisi en boucle, vibre, s'arrête après la durée réglée,
 * puis relance l'alarme plus tard si des répétitions restent.
 */
public class AlarmService extends Service {
    static final String ACTION_START = "io.github.chrissorbadere.alarmes.RING_START";
    static final String ACTION_STOP = "io.github.chrissorbadere.alarmes.RING_STOP";
    static final String ACTION_SNOOZE = "io.github.chrissorbadere.alarmes.RING_SNOOZE";
    static final String ACTION_DONE = "io.github.chrissorbadere.alarmes.RING_DONE";

    static volatile int ringingNid = 0;

    private final Handler handler = new Handler(Looper.getMainLooper());
    private MediaPlayer player;
    private Vibrator vibrator;
    private PowerManager.WakeLock wakeLock;
    private PowerManager.WakeLock screenLock;
    private Runnable timeout;
    private int curNid = 0; // identifiant de la notification (= première alarme arrivée)
    /** Alarmes qui sonnent en ce moment : deux alarmes à la même heure s'affichent ensemble. */
    private final java.util.LinkedHashMap<Integer, JSONObject> group = new java.util.LinkedHashMap<>();

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    static JSONObject parse(String json) {
        try {
            return json != null ? new JSONObject(json) : new JSONObject();
        } catch (Exception e) {
            return new JSONObject();
        }
    }

    private static int rank(JSONObject a) {
        switch (a.optString("levelLabel", "")) {
            case "Urgent": return 4;
            case "Important": return 3;
            case "Info": return 1;
            default: return 2;
        }
    }

    /** Une seule alarme : telle quelle. Plusieurs : résumé + liste « items », la plus urgente en tête. */
    static JSONObject merge(java.util.Collection<JSONObject> all) {
        java.util.List<JSONObject> l = new java.util.ArrayList<>(all);
        if (l.size() == 1) return l.get(0);
        java.util.Collections.sort(l, (x, y) -> rank(y) - rank(x));
        JSONObject m = new JSONObject();
        try {
            StringBuilder t = new StringBuilder(), b = new StringBuilder();
            org.json.JSONArray items = new org.json.JSONArray();
            for (JSONObject a : l) {
                if (t.length() > 0) t.append(" + ");
                t.append(a.optString("title", "Alarme"));
                b.append(b.length() > 0 ? "\n" : "").append("• ").append(a.optString("title", "Alarme"));
                items.put(a);
            }
            m.put("title", t.toString()).put("body", b.toString()).put("color", l.isEmpty() ? "" : l.get(0).optString("color"))
                .put("mode", "alarm").put("items", items);
        } catch (Exception ignored) {}
        return m;
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent == null || intent.getAction() == null) {
            if (curNid == 0) stopSelf();
            return START_NOT_STICKY;
        }
        String action = intent.getAction();
        int nid = intent.getIntExtra("nid", 0);
        String json = intent.getStringExtra("json");
        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);

        if (ACTION_START.equals(action)) {
            JSONObject a = parse(json);
            boolean together = !group.isEmpty();
            if (together) AlarmStore.log(this, "Une autre alarme sonne déjà : les deux s'affichent ensemble");
            else curNid = nid;
            group.put(nid, a);
            nid = curNid;
            final JSONObject shown = merge(group.values());
            AlarmStore.ensureChannels(this);
            Notification n = AlarmReceiver.buildRingNotification(this, nid, shown);
            try {
                if (Build.VERSION.SDK_INT >= 29) {
                    startForeground(nid, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK);
                } else {
                    startForeground(nid, n);
                }
            } catch (Exception e) {
                Log.w(AlarmStore.TAG, "startForeground impossible", e);
                AlarmStore.log(this, "ERREUR : sonnerie refusée par Android (" + e.getClass().getSimpleName() + ") → notification seule");
                AlarmReceiver.show(this, nid, shown);
                stopSoundAndVibration();
                group.clear();
                curNid = 0;
                stopSelf();
                return START_NOT_STICKY;
            }
            int minutes = Math.max(1, Math.min(5, a.optInt("durationMin", 2)));
            acquireWakeLock(minutes * 60000L + 30000L);
            int fadeSec = Math.max(0, Math.min(300, a.optInt("fadeSec", 0)));
            if (a.optBoolean("maxVol", false)) raiseAlarmVolume();
            if (!together) {
                boolean otherAudio = false;
                try {
                    otherAudio = ((AudioManager) getSystemService(Context.AUDIO_SERVICE)).isMusicActive();
                } catch (Exception ignored) {}
                requestFocus();
                startSound(a.optString("soundUri", ""), fadeSec, otherAudio);
                AlarmStore.log(this, "Sonnerie lancée" + (player == null ? " (ERREUR : aucun son lisible)" : "")
                    + (otherAudio ? " · autre son en cours (mis en pause)" : ""));
                if (fadeSec > 0) {
                    handler.removeCallbacks(vibrateTask);
                    handler.postDelayed(vibrateTask, fadeSec * 500L);
                } else {
                    startVibration();
                }
            }
            if (a.optBoolean("speak", false)) startSpeak(shown.optString("title", ""));
            wakeScreen();
            final int fnid = nid;
            handler.postDelayed(() -> openAlarmScreen(fnid), 400);
            ringingNid = nid;
            if (timeout != null) handler.removeCallbacks(timeout);
            timeout = this::onTimeout;
            handler.postDelayed(timeout, minutes * 60000L);
            return START_NOT_STICKY;
        }

        if (nid == 0) nid = curNid;

        if (ACTION_STOP.equals(action)) {
            if (group.isEmpty()) AlarmStore.removeSnooze(this, AlarmStore.snoozeNidOf(nid));
            else {
                AlarmStore.log(this, group.size() > 1 ? "Arrêtées (" + group.size() + ")" : "Arrêtée");
                for (int n : group.keySet()) AlarmStore.removeSnooze(this, AlarmStore.snoozeNidOf(n));
                AlarmReceiver.showCatchUp(this, merge(group.values()));
            }
            nm.cancel(nid);
            finishRing();
            return START_NOT_STICKY;
        }

        if (ACTION_SNOOZE.equals(action)) {
            int minutes = intent.getIntExtra("minutes", 0);
            AlarmStore.log(this, "Reportée" + (minutes > 0 ? " de " + minutes + " min" : ""));
            JSONObject a = group.isEmpty() ? parse(json) : merge(group.values());
            AlarmReceiver.snoozeAll(this, nid, a, minutes);
            nm.cancel(nid);
            finishRing();
            return START_NOT_STICKY;
        }

        if (curNid == 0) stopSelf();
        return START_NOT_STICKY;
    }

    /** Ouvre l'écran plein même si le téléphone est en cours d'utilisation
     *  (possible grâce à l'autorisation « Afficher par-dessus les autres applis »). */
    private void openAlarmScreen(int nid) {
        if (curNid != nid || group.isEmpty()) return;
        try {
            Intent i = new Intent(this, AlarmActivity.class);
            i.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_NO_USER_ACTION | Intent.FLAG_ACTIVITY_EXCLUDE_FROM_RECENTS);
            i.putExtra("nid", nid);
            i.putExtra("json", merge(group.values()).toString());
            startActivity(i);
        } catch (Exception e) {
            Log.w(AlarmStore.TAG, "Ouverture de l'écran d'alarme refusée", e);
            AlarmStore.log(this, "ERREUR : écran d'alarme refusé (" + e.getClass().getSimpleName() + ")");
        }
    }

    /** Personne n'a arrêté l'alarme pendant la durée prévue. */
    private void onTimeout() {
        java.util.LinkedHashMap<Integer, JSONObject> all = new java.util.LinkedHashMap<>(group);
        java.util.Map<Integer, Long> again = new java.util.HashMap<>();
        for (java.util.Map.Entry<Integer, JSONObject> e : all.entrySet()) {
            JSONObject a = e.getValue();
            int done = a.optInt("ringIndex", 0), max = Math.max(0, Math.min(5, a.optInt("repeats", 0)));
            AlarmStore.log(this, "Pas de réponse pendant la durée de sonnerie" + (done < max ? " → nouvelle sonnerie programmée" : ""));
            if (done < max) again.put(e.getKey(), AlarmReceiver.snooze(this, e.getKey(), a, done + 1, 0));
        }
        finishRing();
        for (java.util.Map.Entry<Integer, JSONObject> e : all.entrySet()) {
            Long at = again.get(e.getKey());
            JSONObject a = e.getValue();
            AlarmReceiver.showInfo(this, e.getKey(), a, at == null ? "Alarme manquée"
                : "Pas de réponse : nouvelle sonnerie à " + AlarmReceiver.hhmm(at) + " (" + (a.optInt("ringIndex", 0) + 1) + "/" + Math.min(5, a.optInt("repeats", 0)) + ")", at != null);
        }
    }

    private void finishRing() {
        if (timeout != null) handler.removeCallbacks(timeout);
        timeout = null;
        stopSoundAndVibration();
        releaseWakeLock();
        int nid = curNid;
        ringingNid = 0;
        curNid = 0;
        group.clear();
        Intent done = new Intent(ACTION_DONE);
        done.setPackage(getPackageName());
        done.putExtra("nid", nid);
        sendBroadcast(done);
        try {
            if (Build.VERSION.SDK_INT >= 24) stopForeground(Service.STOP_FOREGROUND_REMOVE);
            else stopForeground(true);
        } catch (Exception ignored) {}
        stopSelf();
    }

    private static AudioAttributes alarmAttributes() {
        return new AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_ALARM)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
            .build();
    }

    static MediaPlayer createPlayer(Context c, String soundUri, boolean loop) {
        Uri[] candidates = new Uri[] {
            soundUri != null && !soundUri.isEmpty() ? Uri.parse(soundUri) : null,
            RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM),
            RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE),
            RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION),
        };
        for (int i = 0; i <= candidates.length; i++) {
            // dernier recours : son embarqué, lisible même avant le déverrouillage
            boolean own = i == candidates.length;
            Uri u = own ? Uri.parse("android.resource://" + c.getPackageName() + "/" + R.raw.secours) : candidates[i];
            if (u == null) continue;
            MediaPlayer mp = new MediaPlayer();
            try {
                mp.setAudioAttributes(alarmAttributes());
                if (own) {
                    try (android.content.res.AssetFileDescriptor fd = c.getResources().openRawResourceFd(R.raw.secours)) {
                        mp.setDataSource(fd.getFileDescriptor(), fd.getStartOffset(), fd.getLength());
                    }
                } else mp.setDataSource(c, u);
                mp.setLooping(loop);
                mp.prepare();
                return mp;
            } catch (Exception e) {
                Log.w(AlarmStore.TAG, "Son illisible : " + u, e);
                try {
                    mp.release();
                } catch (Exception ignored) {}
            }
        }
        return null;
    }

    // ---------- Volume progressif et volume max ----------
    private final Runnable vibrateTask = this::startVibration;
    private Runnable fadeTask = null;
    private int savedAlarmVolume = -1;

    private void raiseAlarmVolume() {
        try {
            AudioManager am = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
            if (savedAlarmVolume < 0) savedAlarmVolume = am.getStreamVolume(AudioManager.STREAM_ALARM);
            am.setStreamVolume(AudioManager.STREAM_ALARM, am.getStreamMaxVolume(AudioManager.STREAM_ALARM), 0);
        } catch (Exception e) {
            Log.w(AlarmStore.TAG, "Volume max impossible", e);
        }
    }

    private void restoreAlarmVolume() {
        if (savedAlarmVolume < 0) return;
        try {
            AudioManager am = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
            am.setStreamVolume(AudioManager.STREAM_ALARM, savedAlarmVolume, 0);
        } catch (Exception ignored) {}
        savedAlarmVolume = -1;
    }

    // ---------- Priorité audio : met en pause podcasts et musique pendant l'alarme ----------
    private AudioFocusRequest focusReq = null;
    private final AudioManager.OnAudioFocusChangeListener focusListener = fc -> {};

    private void requestFocus() {
        try {
            AudioManager am = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
            if (Build.VERSION.SDK_INT >= 26) {
                if (focusReq == null) focusReq = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT)
                    .setAudioAttributes(alarmAttributes())
                    .setOnAudioFocusChangeListener(focusListener)
                    .build();
                am.requestAudioFocus(focusReq);
            } else {
                am.requestAudioFocus(focusListener, AudioManager.STREAM_ALARM, AudioManager.AUDIOFOCUS_GAIN_TRANSIENT);
            }
        } catch (Exception e) {
            Log.w(AlarmStore.TAG, "Priorité audio refusée", e);
        }
    }

    private void abandonFocus() {
        try {
            AudioManager am = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
            if (Build.VERSION.SDK_INT >= 26) {
                if (focusReq != null) am.abandonAudioFocusRequest(focusReq);
            } else {
                am.abandonAudioFocus(focusListener);
            }
        } catch (Exception ignored) {}
    }

    private void startSound(String soundUri, int fadeSec, boolean otherAudio) {
        startSound(soundUri);
        if (player == null || fadeSec <= 0) return;
        final long start = System.currentTimeMillis();
        final long total = fadeSec * 1000L;
        final MediaPlayer mp = player;
        // un autre son jouait : on part d'un niveau déjà audible
        final float floor = otherAudio ? 0.35f : 0.02f;
        curVol = floor;
        applyVolume();
        fadeTask = new Runnable() {
            @Override
            public void run() {
                if (player != mp) return;
                float t = Math.min(1f, (System.currentTimeMillis() - start) / (float) total);
                curVol = Math.max(floor, t * t);
                applyVolume();
                if (t < 1f) handler.postDelayed(this, 250);
            }
        };
        handler.postDelayed(fadeTask, 250);
    }

    // ---------- Annonce vocale du titre ----------
    private android.speech.tts.TextToSpeech tts = null;
    private Runnable speakTask = null;
    private float curVol = 1f;
    private boolean ducked = false;

    private void applyVolume() {
        if (player == null) return;
        float v = ducked ? Math.min(curVol, 0.12f) : curVol;
        try {
            player.setVolume(v, v);
        } catch (Exception ignored) {}
    }

    private void startSpeak(String title) {
        stopSpeak();
        final String text = title == null ? "" : title.replaceAll("[^\\p{L}\\p{N}\\p{P}\\s]", " ").replaceAll("\\s+", " ").trim();
        if (text.isEmpty()) return;
        try {
            tts = new android.speech.tts.TextToSpeech(getApplicationContext(), status -> handler.post(() -> {
                if (tts == null) return;
                if (status != android.speech.tts.TextToSpeech.SUCCESS) {
                    AlarmStore.log(this, "Annonce vocale indisponible sur ce téléphone");
                    return;
                }
                try {
                    tts.setLanguage(java.util.Locale.FRANCE);
                    tts.setAudioAttributes(alarmAttributes());
                    tts.setOnUtteranceProgressListener(new android.speech.tts.UtteranceProgressListener() {
                        @Override
                        public void onStart(String id) {
                            handler.post(() -> { ducked = true; applyVolume(); });
                        }

                        @Override
                        public void onDone(String id) {
                            handler.post(() -> { ducked = false; applyVolume(); });
                        }

                        @Override
                        public void onError(String id) {
                            handler.post(() -> { ducked = false; applyVolume(); });
                        }
                    });
                    speakTask = new Runnable() {
                        @Override
                        public void run() {
                            if (tts == null) return;
                            try {
                                tts.speak(text, android.speech.tts.TextToSpeech.QUEUE_FLUSH, null, "alarme");
                            } catch (Exception ignored) {}
                            handler.postDelayed(this, 20000);
                        }
                    };
                    handler.postDelayed(speakTask, 2500);
                } catch (Exception e) {
                    Log.w(AlarmStore.TAG, "Annonce vocale impossible", e);
                }
            }));
        } catch (Exception e) {
            Log.w(AlarmStore.TAG, "Annonce vocale impossible", e);
            tts = null;
        }
    }

    private void stopSpeak() {
        if (speakTask != null) handler.removeCallbacks(speakTask);
        speakTask = null;
        ducked = false;
        if (tts != null) {
            try {
                tts.stop();
                tts.shutdown();
            } catch (Exception ignored) {}
            tts = null;
        }
    }

    private void startSound(String soundUri) {
        stopSound();
        curVol = 1f;
        player = createPlayer(this, soundUri, true);
        if (player != null) {
            try {
                player.start();
            } catch (Exception e) {
                Log.w(AlarmStore.TAG, "Lecture impossible", e);
            }
        }
    }

    private void stopSound() {
        if (player != null) {
            try {
                player.stop();
            } catch (Exception ignored) {}
            try {
                player.release();
            } catch (Exception ignored) {}
            player = null;
        }
    }

    private void startVibration() {
        try {
            vibrator = (Vibrator) getSystemService(Context.VIBRATOR_SERVICE);
            if (vibrator == null || !vibrator.hasVibrator()) return;
            long[] pattern = new long[] { 0, 800, 600 };
            if (Build.VERSION.SDK_INT >= 26) {
                vibrator.vibrate(VibrationEffect.createWaveform(pattern, 0), alarmAttributes());
            } else {
                vibrator.vibrate(pattern, 0);
            }
        } catch (Exception e) {
            Log.w(AlarmStore.TAG, "Vibration impossible", e);
        }
    }

    private void stopSoundAndVibration() {
        handler.removeCallbacks(vibrateTask);
        if (fadeTask != null) handler.removeCallbacks(fadeTask);
        fadeTask = null;
        restoreAlarmVolume();
        KeepAliveService.start(this, null);
        stopSpeak();
        stopSound();
        abandonFocus();
        if (vibrator != null) {
            try {
                vibrator.cancel();
            } catch (Exception ignored) {}
            vibrator = null;
        }
    }

    private void acquireWakeLock(long ms) {
        releaseWakeLock();
        try {
            PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
            wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "Alarmes:sonnerie");
            wakeLock.acquire(ms);
        } catch (Exception ignored) {}
    }

    /** Allume l'écran au moment où l'alarme sonne (comme les réveils du téléphone). */
    @SuppressWarnings("deprecation")
    private void wakeScreen() {
        releaseScreenLock();
        try {
            PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
            screenLock = pm.newWakeLock(
                PowerManager.SCREEN_BRIGHT_WAKE_LOCK | PowerManager.ACQUIRE_CAUSES_WAKEUP | PowerManager.ON_AFTER_RELEASE,
                "Alarmes:ecran");
            screenLock.acquire(60000L);
        } catch (Exception e) {
            Log.w(AlarmStore.TAG, "Allumage de l'écran impossible", e);
        }
    }

    private void releaseScreenLock() {
        if (screenLock != null) {
            try {
                if (screenLock.isHeld()) screenLock.release();
            } catch (Exception ignored) {}
            screenLock = null;
        }
    }

    private void releaseWakeLock() {
        releaseScreenLock();
        if (wakeLock != null) {
            try {
                if (wakeLock.isHeld()) wakeLock.release();
            } catch (Exception ignored) {}
            wakeLock = null;
        }
    }

    @Override
    public void onDestroy() {
        if (timeout != null) handler.removeCallbacks(timeout);
        stopSoundAndVibration();
        releaseWakeLock();
        ringingNid = 0;
        group.clear();
        super.onDestroy();
    }
}
