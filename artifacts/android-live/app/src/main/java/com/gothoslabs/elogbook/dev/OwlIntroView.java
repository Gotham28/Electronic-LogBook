package com.gothoslabs.elogbook.dev;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.Rect;
import android.graphics.RectF;
import android.graphics.Typeface;
import android.view.View;

/** Reuses the five-pose owl atlas from the approved intro. */
final class OwlIntroView extends View {
    private final Bitmap atlas;
    private final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG | Paint.FILTER_BITMAP_FLAG);
    private final Rect source = new Rect();
    private final RectF target = new RectF();
    private final Typeface title = Typeface.create("sans-serif", Typeface.BOLD);
    private final Typeface byline = Typeface.create("sans-serif-medium", Typeface.NORMAL);
    private final float density;
    private float elapsed;

    OwlIntroView(Context context) {
        super(context);
        density = getResources().getDisplayMetrics().density;
        BitmapFactory.Options options = new BitmapFactory.Options();
        options.inScaled = false;
        atlas = BitmapFactory.decodeResource(getResources(), R.drawable.owl_intro_atlas, options);
        setBackgroundColor(Color.rgb(247, 246, 241));
        setContentDescription("Opening GOTHOS Elogbook");
    }

    void setElapsed(float value) { elapsed = value; invalidate(); }

    @Override protected void onDraw(Canvas canvas) {
        super.onDraw(canvas);
        float size = Math.min(192 * density, getWidth() * 0.55f);
        float centerX = getWidth() / 2f;
        float top = getHeight() / 2f - size * 0.7f;
        float progress = Math.min(1f, elapsed / 1100f);
        float eased = 1f - (float) Math.pow(1f - progress, 3);
        float shiftY = (getHeight() - top + size) * (1f - eased);
        float shiftX = -36 * density * (1f - eased);
        int frame = elapsed >= 1050 ? 3 : ((int) (elapsed / 84) % 4 == 0 ? 0
                : ((int) (elapsed / 84) % 4 == 2 ? 2 : 1));
        if (atlas != null) {
            int side = atlas.getHeight();
            source.set(frame * side, 0, (frame + 1) * side, side);
            target.set(centerX - size / 2 + shiftX, top + shiftY,
                    centerX + size / 2 + shiftX, top + size + shiftY);
            paint.setAlpha(255);
            canvas.drawBitmap(atlas, source, target, paint);
        }
        float opacity = Math.max(0f, Math.min(1f, (elapsed - 1100f) / 250f));
        paint.setTextAlign(Paint.Align.CENTER);
        paint.setTypeface(title);
        paint.setTextSize(24 * density);
        paint.setColor(Color.rgb(22, 76, 57));
        paint.setAlpha(Math.round(255 * opacity));
        float baseline = top + size + 25 * density;
        canvas.drawText("GOTHOS Elogbook", centerX, baseline, paint);
        paint.setTypeface(byline);
        paint.setTextSize(10 * density);
        paint.setColor(Color.rgb(100, 119, 108));
        paint.setAlpha(Math.round(255 * opacity));
        canvas.drawText("BY GOTHOS LABS", centerX, baseline + 24 * density, paint);
    }
}
