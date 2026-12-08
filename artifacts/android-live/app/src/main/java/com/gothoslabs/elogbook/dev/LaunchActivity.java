package com.gothoslabs.elogbook.dev;

import android.animation.Animator;
import android.animation.AnimatorListenerAdapter;
import android.animation.ValueAnimator;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.animation.LinearInterpolator;
import com.google.androidbrowserhelper.trusted.LauncherActivity;

/** A short local intro followed by the deployed website; no local web bundle. */
public final class LaunchActivity extends LauncherActivity {
    private final Handler handler = new Handler(Looper.getMainLooper());
    private ValueAnimator animation;
    private boolean resumed;
    private boolean ready;
    private boolean launched;
    private final Runnable finishIntro = () -> {
        ready = true;
        openSiteIfReady();
    };

    @Override protected boolean shouldLaunchImmediately() { return false; }

    @Override protected Uri getLaunchingUrl() {
        Uri requested = getIntent().getData();
        if (requested != null && "https".equals(requested.getScheme())
                && "www.elogbookgothos.in".equals(requested.getHost())
                && (requested.getPort() == -1 || requested.getPort() == 443)
                && requested.getUserInfo() == null) return requested;
        return Uri.parse("https://www.elogbookgothos.in/");
    }

    @Override protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        if (isFinishing()) return;
        OwlIntroView view = new OwlIntroView(this);
        setContentView(view);
        boolean reduceMotion = Build.VERSION.SDK_INT >= 26 && !ValueAnimator.areAnimatorsEnabled();
        if (reduceMotion || savedInstanceState != null) {
            view.setElapsed(1350);
            handler.postDelayed(finishIntro, savedInstanceState != null ? 0 : 2100);
            return;
        }
        animation = ValueAnimator.ofFloat(0f, 1350f);
        animation.setDuration(1350);
        animation.setInterpolator(new LinearInterpolator());
        animation.addUpdateListener(value -> view.setElapsed((float) value.getAnimatedValue()));
        animation.addListener(new AnimatorListenerAdapter() {
            @Override public void onAnimationEnd(Animator animator) {
                handler.postDelayed(finishIntro, 2100);
            }
        });
        // The atlas is decoded once before the animation; no per-frame allocations.
        animation.start();
        handler.postDelayed(finishIntro, 4500);
    }

    private void openSiteIfReady() {
        if (!ready || !resumed || launched || isFinishing()) return;
        launched = true;
        handler.removeCallbacksAndMessages(null);
        launchTwa();
    }

    @Override protected void onResume() {
        super.onResume();
        resumed = true;
        openSiteIfReady();
    }

    @Override protected void onPause() {
        resumed = false;
        super.onPause();
        if (!launched) {
            if (animation != null) animation.cancel();
            handler.removeCallbacksAndMessages(null);
            ready = true;
        }
    }

    @Override protected void onDestroy() {
        handler.removeCallbacksAndMessages(null);
        if (animation != null) {
            animation.removeAllListeners();
            animation.cancel();
        }
        super.onDestroy();
    }
}
