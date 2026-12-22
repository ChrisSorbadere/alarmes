package io.github.chrissorbadere.alarmes;

import android.app.Activity;
import android.app.Dialog;
import android.app.KeyguardManager;
import android.app.NotificationManager;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.ColorDrawable;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.HorizontalScrollView;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import androidx.core.content.ContextCompat;
import java.io.File;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import org.json.JSONObject;

/** Écran plein qui s'affiche quand une alarme sonne, même téléphone verrouillé. */
public class AlarmActivity extends Activity {
    private int nid;
    private String json;
    private JSONObject data;
    private boolean registered = false;
    private boolean launching = false;
    private final BroadcastReceiver doneReceiver = new BroadcastReceiver() {
        @Override
        public void onReceive(Context c, Intent i) {
            int n = i.getIntExtra("nid", 0);
            if (!launching && (n == 0 || n == nid)) finish();
        }
    };

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        if (savedInstanceState == null) AlarmStore.log(this, "Écran d'alarme affiché");
        if (Build.VERSION.SDK_INT >= 27) {
            setShowWhenLocked(true);
            setTurnScreenOn(true);
        } else {
            getWindow().addFlags(WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED
                | WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON);
        }
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        regular = font(R.font.archivo_regular);
        semi = font(R.font.archivo_semibold);
        extra = font(R.font.archivo_extrabold);
        load(getIntent());
        build();
        tick.run();
        ContextCompat.registerReceiver(this, doneReceiver, new IntentFilter(AlarmService.ACTION_DONE), ContextCompat.RECEIVER_NOT_EXPORTED);
        registered = true;
    }

    @Override
    protected void onDestroy() {
        ticker.removeCallbacks(tick);
        if (registered) {
            try {
                unregisterReceiver(doneReceiver);
            } catch (Exception ignored) {}
        }
        super.onDestroy();
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        load(intent);
        build();
    }

    private void load(Intent intent) {
        nid = intent.getIntExtra("nid", 0);
        json = intent.getStringExtra("json");
        data = AlarmService.parse(json);
    }

    private int dp(float v) {
        return (int) TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v, getResources().getDisplayMetrics());
    }

    // ---------- Couleurs : le contraste est toujours d'au moins 4,5:1 ----------
    private static final int NIGHT_BG = Color.parseColor("#121212");
    private static final int NIGHT_INK = Color.parseColor("#f3f2ee");
    private static final int DAY_INK = Color.parseColor("#141414");

    /** Assombrit (fond sous un texte blanc) ou éclaircit (accent sur fond de nuit) jusqu'à être lisible. */
    static int readable(int c, int against, boolean darken) {
        for (int i = 0; i < 24 && androidx.core.graphics.ColorUtils.calculateContrast(c, against) < 4.6; i++)
            c = androidx.core.graphics.ColorUtils.blendARGB(c, darken ? Color.BLACK : Color.WHITE, 0.08f);
        return c;
    }

    /** De 21 h à 8 h : écran sombre, pour ne pas éblouir. */
    static boolean isNight(int hour) {
        return hour >= 21 || hour < 8;
    }

    private Typeface font(int id) {
        try {
            Typeface t = androidx.core.content.res.ResourcesCompat.getFont(this, id);
            if (t != null) return t;
        } catch (Exception ignored) {}
        return Typeface.DEFAULT;
    }

    private Typeface regular, semi, extra;
    private TextView clock, day;
    private final android.os.Handler ticker = new android.os.Handler(android.os.Looper.getMainLooper());
    private final Runnable tick = new Runnable() {
        @Override
        public void run() {
            Date now = new Date();
            if (clock != null) clock.setText(new SimpleDateFormat("HH:mm", Locale.FRANCE).format(now));
            if (day != null) {
                String d = new SimpleDateFormat("EEEE d MMMM", Locale.FRANCE).format(now);
                day.setText(d.substring(0, 1).toUpperCase(Locale.FRANCE) + d.substring(1));
            }
            ticker.postDelayed(this, 1000L);
        }
    };

    private TextView text(String t, float size, Typeface f, int color) {
        TextView v = new TextView(this);
        v.setText(t);
        v.setTextSize(TypedValue.COMPLEX_UNIT_DIP, size);
        v.setTypeface(f);
        v.setTextColor(color);
        return v;
    }

    /** Bouton plein (bg opaque) ou à contour (stroke > 0). */
    private Button button(String label, int bg, int fg, float stroke) {
        Button b = new Button(this);
        b.setText(label);
        b.setAllCaps(false);
        b.setTextSize(TypedValue.COMPLEX_UNIT_DIP, 16);
        b.setTypeface(semi);
        b.setTextColor(fg);
        b.setSingleLine(true);
        b.setEllipsize(android.text.TextUtils.TruncateAt.END);
        b.setStateListAnimator(null);
        GradientDrawable d = new GradientDrawable();
        d.setColor(bg);
        d.setCornerRadius(dp(6));
        if (stroke > 0) d.setStroke(dp(stroke), fg);
        b.setBackground(new android.graphics.drawable.RippleDrawable(android.content.res.ColorStateList.valueOf(Color.argb(60, 128, 128, 128)), d, null));
        b.setPadding(dp(10), dp(8), dp(10), dp(8));
        b.setGravity(Gravity.CENTER);
        b.setMinimumWidth(0);
        b.setMinWidth(0);
        return b;
    }

    private Button iconButton(String label, int icon, int fg) {
        Button b = button(label, Color.TRANSPARENT, fg, 1.5f);
        android.graphics.drawable.Drawable d = ContextCompat.getDrawable(this, icon);
        if (d != null) {
            d = d.mutate();
            d.setTint(fg);
            d.setBounds(0, 0, dp(22), dp(22));
            b.setCompoundDrawables(d, null, null, null);
            b.setCompoundDrawablePadding(dp(8));
        }
        return b;
    }

    /** Charge une photo réduite pour ne pas saturer la mémoire. */
    static Bitmap loadPhoto(File f, int maxPx) {
        if (f == null || !f.exists()) return null;
        BitmapFactory.Options o = new BitmapFactory.Options();
        o.inJustDecodeBounds = true;
        BitmapFactory.decodeFile(f.getAbsolutePath(), o);
        int sample = 1;
        while (Math.max(o.outWidth, o.outHeight) / (sample * 2) >= maxPx) sample *= 2;
        BitmapFactory.Options o2 = new BitmapFactory.Options();
        o2.inSampleSize = sample;
        try {
            return BitmapFactory.decodeFile(f.getAbsolutePath(), o2);
        } catch (OutOfMemoryError e) {
            return null;
        }
    }

    static File photoFile(Context c, String alarmId, int i) {
        return new File(new File(c.getFilesDir(), "photos"), AlarmNativePlugin.safeId(alarmId) + "_" + i + ".jpg");
    }

    private void showPhotoFull(File f) {
        Bitmap bm = loadPhoto(f, 2048);
        if (bm == null) return;
        Dialog d = new Dialog(this, android.R.style.Theme_Black_NoTitleBar_Fullscreen);
        d.requestWindowFeature(Window.FEATURE_NO_TITLE);
        ImageView iv = new ImageView(this);
        iv.setImageBitmap(bm);
        iv.setScaleType(ImageView.ScaleType.FIT_CENTER);
        iv.setBackgroundColor(Color.BLACK);
        iv.setOnClickListener(v -> d.dismiss());
        d.setContentView(iv);
        if (d.getWindow() != null) d.getWindow().setBackgroundDrawable(new ColorDrawable(Color.BLACK));
        d.show();
    }

    private void build() {
        org.json.JSONArray items = data.optJSONArray("items");
        int count = items == null ? 1 : items.length();
        int color = AlarmReceiver.parseColor(data.optString("color", "#1c7a46"));
        String alarmId = data.optString("alarmId", "");
        boolean night = isNight(java.util.Calendar.getInstance().get(java.util.Calendar.HOUR_OF_DAY));

        // Fond : première photo floutée si elle existe ; sinon la couleur d'urgence le jour, sombre la nuit
        Bitmap bgBm = null;
        if (count == 1 && data.optInt("photoCount", 0) > 0 && !alarmId.isEmpty()) bgBm = loadPhoto(photoFile(this, alarmId, 0), 64);
        boolean photoBg = bgBm != null;
        boolean dark = photoBg || night;
        int bgColor = photoBg ? Color.BLACK : night ? NIGHT_BG : readable(color, Color.WHITE, true);
        int fg = dark ? NIGHT_INK : Color.WHITE;
        int accent = readable(color, NIGHT_BG, false);

        FrameLayout frame = new FrameLayout(this);
        frame.setBackgroundColor(bgColor);
        if (photoBg) {
            ImageView bg = new ImageView(this);
            bg.setImageBitmap(bgBm);
            bg.setScaleType(ImageView.ScaleType.CENTER_CROP);
            if (Build.VERSION.SDK_INT >= 31) {
                try {
                    bg.setRenderEffect(android.graphics.RenderEffect.createBlurEffect(dp(18), dp(18), android.graphics.Shader.TileMode.CLAMP));
                } catch (Exception ignored) {}
            }
            frame.addView(bg, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
            View scrim = new View(this);
            scrim.setBackgroundColor(Color.argb(200, 12, 12, 12));
            frame.addView(scrim, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        }

        // Écran = zone défilante (heure, titre, photos, description) + panneau du bas TOUJOURS visible (reporter, Arrêter)
        LinearLayout outer = new LinearLayout(this);
        outer.setOrientation(LinearLayout.VERTICAL);
        frame.addView(outer, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        ScrollView topScroll = new ScrollView(this);
        topScroll.setFillViewport(true);
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        topScroll.addView(root, new ScrollView.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        outer.addView(topScroll, new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, 0, 1f));
        LinearLayout bottom = new LinearLayout(this);
        bottom.setOrientation(LinearLayout.VERTICAL);
        outer.addView(bottom, new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT));
        root.setPadding(dp(22), dp(28), dp(22), dp(12));
        bottom.setPadding(dp(22), dp(6), dp(22), dp(16));
        outer.setOnApplyWindowInsetsListener((v, insets) -> {
            root.setPadding(dp(22), dp(20) + insets.getSystemWindowInsetTop(), dp(22), dp(12));
            bottom.setPadding(dp(22), dp(6), dp(22), dp(12) + insets.getSystemWindowInsetBottom());
            return insets;
        });
        // taille limitée : les grands caractères du téléphone ne doivent pas pousser les boutons hors de l'écran
        float fs = Math.min(1.15f, getResources().getConfiguration().fontScale);

        clock = text("", count > 1 ? 72 : 100, extra, fg);
        clock.setLetterSpacing(-0.05f);
        clock.setIncludeFontPadding(false);
        clock.setFontFeatureSettings("tnum");
        clock.setSingleLine(true);
        if (Build.VERSION.SDK_INT >= 26) clock.setAutoSizeTextTypeUniformWithConfiguration(48, count > 1 ? 72 : 100, 2, TypedValue.COMPLEX_UNIT_DIP);
        root.addView(clock, new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, dp(count > 1 ? 80 : 108)));
        day = text("", 17 * fs, regular, fg);
        root.addView(day);
        ticker.removeCallbacks(tick);
        tick.run();

        if (count > 1) {
            TextView both = text(count + " alarmes en même temps", 17 * fs, semi, fg);
            both.setPadding(0, dp(8), 0, 0);
            root.addView(both);
        }
        for (int i = 0; i < count; i++) addItem(root, items == null ? data : items.optJSONObject(i), fg, dark, fs, count > 1);

        // Reporter : durée au choix
        TextView later = text(count > 1 ? "Tout reporter de" : "Reporter de", 14 * fs, regular, fg);
        later.setPadding(0, dp(6), 0, dp(6));
        bottom.addView(later);
        java.util.TreeSet<Integer> choices = new java.util.TreeSet<>(java.util.Arrays.asList(5, 10, 30, 60));
        int def = AlarmStore.snoozeMinutes(this);
        choices.add(def);
        LinearLayout row = new LinearLayout(this);
        row.setOrientation(LinearLayout.HORIZONTAL);
        int k = 0;
        for (int min : choices) {
            Button sb = button(min >= 60 ? (min / 60) + " h" + (min % 60 > 0 ? " " + (min % 60) : "") : min + " min", Color.TRANSPARENT, fg, min == def ? 3f : 1.5f);
            if (Build.VERSION.SDK_INT >= 26) sb.setAutoSizeTextTypeUniformWithConfiguration(11, 17, 1, TypedValue.COMPLEX_UNIT_DIP);
            if (min == def) sb.setTypeface(extra);
            sb.setPadding(dp(3), dp(10), dp(3), dp(10));
            LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(0, dp(58), 1f);
            if (k++ > 0) lp.setMargins(dp(8), 0, 0, 0);
            final int fmin = min;
            sb.setOnClickListener(v -> {
                sendToService(AlarmService.ACTION_SNOOZE, fmin);
                finish();
            });
            row.addView(sb, lp);
        }
        bottom.addView(row);

        Button stop = button(count > 1 ? "Tout arrêter" : "Arrêter", dark ? accent : Color.WHITE, DAY_INK, 0);
        stop.setTextSize(TypedValue.COMPLEX_UNIT_DIP, 26);
        stop.setTypeface(extra);
        LinearLayout.LayoutParams stopLp = new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, dp(76));
        stopLp.setMargins(0, dp(12), 0, 0);
        bottom.addView(stop, stopLp);
        stop.setOnClickListener(v -> {
            sendToService(AlarmService.ACTION_STOP, 0);
            finish();
        });

        TextView details = text("Voir les détails dans l’appli", 14.5f * fs, regular, fg);
        details.setGravity(Gravity.CENTER);
        details.setMinHeight(dp(44));
        bottom.addView(details);
        details.setOnClickListener(v -> {
            Intent i = new Intent(this, MainActivity.class);
            i.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
            if (!alarmId.isEmpty()) i.putExtra("openAlarm", alarmId);
            stopAndLaunch(i);
        });

        setContentView(frame);
    }

    /** Une alarme : urgence, titre, description, photos, appel et itinéraire. */
    private void addItem(LinearLayout root, JSONObject a, int fg, boolean dark, float fs, boolean several) {
        if (a == null) return;
        String alarmId = a.optString("alarmId", "");
        int photoCount = a.optInt("photoCount", 0);
        int tint = dark ? readable(AlarmReceiver.parseColor(a.optString("color", "#1c7a46")), NIGHT_BG, false) : fg;

        String tag = a.optString("levelLabel", "");
        LinearLayout lv = new LinearLayout(this);
        lv.setOrientation(LinearLayout.VERTICAL);
        View bar = new View(this);
        bar.setBackgroundColor(tint);
        lv.addView(bar, new LinearLayout.LayoutParams(tag.isEmpty() ? dp(40) : LinearLayout.LayoutParams.MATCH_PARENT, dp(4)));
        if (!tag.isEmpty()) {
            TextView t = text(tag, 16, extra, tint);
            t.setPadding(0, dp(5), 0, 0);
            lv.addView(t);
        }
        LinearLayout.LayoutParams lvp = new LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        lvp.setMargins(0, dp(16), 0, 0);
        root.addView(lv, lvp);

        TextView title = text(a.optString("title", "Alarme"), (several ? 23 : 30) * fs, extra, fg);
        title.setMaxLines(3);
        title.setEllipsize(android.text.TextUtils.TruncateAt.END);
        title.setPadding(0, dp(8), 0, dp(6));
        root.addView(title);

        String body = a.optString("body", "");
        if (!body.isEmpty()) {
            TextView b = text(body, (several ? 17 : 19) * fs, regular, fg);
            b.setLineSpacing(0, 1.2f);
            root.addView(b);
        }

        if (photoCount > 0 && !alarmId.isEmpty()) {
            HorizontalScrollView hs = new HorizontalScrollView(this);
            hs.setHorizontalScrollBarEnabled(false);
            LinearLayout strip = new LinearLayout(this);
            strip.setOrientation(LinearLayout.HORIZONTAL);
            int h = dp(photoCount == 1 ? 170 : 130);
            int shown = 0;
            for (int i = 0; i < photoCount; i++) {
                File f = photoFile(this, alarmId, i);
                Bitmap bm = loadPhoto(f, 900);
                if (bm == null) continue;
                ImageView iv = new ImageView(this);
                iv.setImageBitmap(bm);
                iv.setScaleType(ImageView.ScaleType.CENTER_CROP);
                iv.setClipToOutline(true);
                GradientDrawable bg = new GradientDrawable();
                bg.setCornerRadius(dp(6));
                bg.setColor(Color.DKGRAY);
                iv.setBackground(bg);
                int w = photoCount == 1 ? ViewGroup.LayoutParams.MATCH_PARENT : (int) (h * Math.max(0.6, Math.min(1.6, bm.getWidth() / (double) bm.getHeight())));
                LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(w, h);
                if (shown > 0) lp.setMargins(dp(8), 0, 0, 0);
                iv.setContentDescription("Photo jointe, toucher pour agrandir");
                iv.setOnClickListener(v -> showPhotoFull(f));
                strip.addView(iv, lp);
                shown++;
            }
            if (shown > 0) {
                LinearLayout.LayoutParams sp = new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, h);
                sp.setMargins(0, dp(14), 0, 0);
                if (photoCount == 1) root.addView(strip, sp);
                else {
                    hs.addView(strip);
                    root.addView(hs, sp);
                }
            }
        }

        String phone = a.optString("contactPhone", ""), cname = a.optString("contactName", "");
        String navUrl = a.optString("placeNavUrl", ""), plabel = a.optString("placeLabel", "");
        if (phone.isEmpty() && navUrl.isEmpty()) return;
        boolean both = !phone.isEmpty() && !navUrl.isEmpty();
        LinearLayout extraRow = new LinearLayout(this);
        extraRow.setOrientation(LinearLayout.HORIZONTAL);
        extraRow.setPadding(0, dp(14), 0, 0);
        if (!phone.isEmpty()) {
            Button call = iconButton("Appeler" + (cname.isEmpty() || both ? "" : " " + cname), R.drawable.ic_tel, fg);
            call.setOnClickListener(v -> stopAndLaunch(new Intent(Intent.ACTION_DIAL, Uri.parse("tel:" + phone.replaceAll("[^0-9+]", "")))));
            extraRow.addView(call, new LinearLayout.LayoutParams(0, dp(52), 1f));
        }
        if (!navUrl.isEmpty()) {
            Button go = iconButton("Itinéraire" + (plabel.isEmpty() || both ? "" : " · " + plabel), R.drawable.ic_lieu, fg);
            go.setOnClickListener(v -> stopAndLaunch(new Intent(Intent.ACTION_VIEW, Uri.parse(navUrl))));
            LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(0, dp(52), 1f);
            if (both) lp.setMargins(dp(10), 0, 0, 0);
            extraRow.addView(go, lp);
        }
        root.addView(extraRow);
    }

    private void sendToService(String action) {
        sendToService(action, 0);
    }

    private void sendToService(String action, int minutes) {
        Intent i = new Intent(this, AlarmService.class).setAction(action).putExtra("nid", nid);
        if (minutes > 0) i.putExtra("minutes", minutes);
        if (json != null) i.putExtra("json", json);
        try {
            startService(i);
        } catch (Exception e) {
            NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            nm.cancel(nid);
            if (AlarmService.ACTION_SNOOZE.equals(action)) AlarmReceiver.snoozeAll(this, nid, data, minutes);
        }
        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        nm.cancel(nid);
    }

    /** Arrête la sonnerie, déverrouille si besoin, puis ouvre l'appli demandée. */
    private void stopAndLaunch(Intent target) {
        launching = true;
        sendToService(AlarmService.ACTION_STOP);
        target.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        Runnable go = () -> {
            try {
                startActivity(target);
            } catch (Exception ignored) {}
            finish();
        };
        KeyguardManager km = (KeyguardManager) getSystemService(Context.KEYGUARD_SERVICE);
        if (Build.VERSION.SDK_INT >= 26 && km != null && km.isKeyguardLocked()) {
            km.requestDismissKeyguard(this, new KeyguardManager.KeyguardDismissCallback() {
                @Override
                public void onDismissSucceeded() {
                    go.run();
                }

                @Override
                public void onDismissCancelled() {
                    launching = false;
                    finish();
                }

                @Override
                public void onDismissError() {
                    launching = false;
                    finish();
                }
            });
        } else {
            go.run();
        }
    }
}
