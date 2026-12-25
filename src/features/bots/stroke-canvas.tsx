// Reusable dotted-guide drawing canvas (#227): a Skia picture with the mock's minato guide
// (hint() in design/mock/js/create.js) and a RNGH raw-touch pan that records one freehand stroke.
// On release it checks the mock's rules (8+ points, ≥ 60 dp wide and tall) and hands shapeFromStroke()
// back; the small "もう少し大きく描いてください" refusal is passed to onReject. Used by the new-Agent
// screen and available for the appearance screen: give it a measured box (flex: 1 or fixed size).
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, View, type LayoutChangeEvent, type StyleProp, type ViewStyle } from 'react-native';
import { Canvas, PaintStyle, Picture, Skia, StrokeCap, StrokeJoin, type SkPicture } from '@shopify/react-native-skia';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import {
  SHAPES, STROKE_TOO_SMALL_MESSAGE, isValidOutline, shapeFromStroke, strokeProblem,
  type ShapeName, type StrokePoint, type StrokeShape,
} from '../../components/face-shapes';
import { useTheme } from '../../theme';

const TAU = Math.PI * 2;
const GUIDE_POINTS = 96;

function disposeSkia(obj: { dispose?: () => void } | null): void {
  if (typeof obj?.dispose === 'function') obj.dispose();
}

export interface StrokeCanvasResult {
  shape: StrokeShape;
  points: readonly StrokePoint[];
}

export interface StrokeCanvasProps {
  /** Dotted guide outline; defaults to SHAPES.minato (the mock's hint()). */
  guide?: ShapeName | readonly number[];
  /** Guide centre as a fraction of the canvas height; defaults to 0.4 (mock `world.H * .4`). */
  guideCenterY?: number;
  /** Guide radius in dp; defaults to min(width · .32, 128). */
  guideRadius?: number;
  /** Ink colour; defaults to the foreground colour. */
  inkColor?: string;
  /** Guide colour; defaults to the foreground colour at the mock's opacity. */
  guideColor?: string;
  /** Freehand stroke width in dp (mock 11). */
  strokeWidth?: number;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
  accessibilityLabel?: string;
  /** True from touch-down to release (the screen hides its helper text while drawing). */
  onDrawingChange?: (drawing: boolean) => void;
  /** A valid stroke: shapeFromStroke() result and the sampled points (in canvas coordinates). */
  onComplete?: (result: StrokeCanvasResult) => void;
  /** A too-short / too-small stroke; message is 「もう少し大きく描いてください」. */
  onReject?: (message: string) => void;
}

function guideOutlineOf(guide: ShapeName | readonly number[] | undefined): readonly number[] {
  if (typeof guide === 'string') return Object.prototype.hasOwnProperty.call(SHAPES, guide) ? SHAPES[guide] : SHAPES.minato;
  if (Array.isArray(guide) && isValidOutline(guide)) return guide;
  return SHAPES.minato;
}

interface PictureOptions {
  width: number;
  height: number;
  points: readonly StrokePoint[];
  guide: readonly number[];
  guideCenterY?: number;
  guideRadius?: number;
  inkColor: string;
  guideColor: string;
  guideAlpha: number;
  strokeWidth: number;
}

function buildStrokePicture(options: PictureOptions): SkPicture | null {
  const { width, height, points, guide, inkColor, guideColor, guideAlpha, strokeWidth } = options;
  if (!(width > 0) || !(height > 0)) return null;
  const recorder = Skia.PictureRecorder();
  const canvas = recorder.beginRecording(Skia.XYWHRect(0, 0, width, height));
  canvas.clear(Float32Array.of(0, 0, 0, 0));
  const paint = Skia.Paint();
  paint.setAntiAlias(true);
  try {
    if (points.length) {
      paint.setStyle(PaintStyle.Stroke);
      paint.setStrokeWidth(strokeWidth);
      paint.setStrokeCap(StrokeCap.Round);
      paint.setStrokeJoin(StrokeJoin.Round);
      paint.setColor(Skia.Color(inkColor));
      if (points.length === 1) {
        const [x, y] = points[0]!;
        paint.setStyle(PaintStyle.Fill);
        canvas.drawCircle(x, y, strokeWidth / 2, paint);
      } else {
        const builder = Skia.PathBuilder.Make().moveTo(points[0]![0], points[0]![1]);
        for (let i = 1; i < points.length; i++) builder.lineTo(points[i]![0], points[i]![1]);
        const path = builder.detach();
        canvas.drawPath(path, paint);
        disposeSkia(path);
      }
    } else {
      const m = guide.length;
      if (m) {
        const cx = width / 2;
        const cy = (options.guideCenterY ?? 0.4) * height;
        const radius = options.guideRadius ?? Math.min(width * 0.32, 128);
        const builder = Skia.PathBuilder.Make();
        for (let i = 0; i < GUIDE_POINTS; i++) {
          const at = (i / GUIDE_POINTS) * m;
          const a = Math.floor(at);
          const f = at - a;
          const sample = guide[a % m]! + (guide[(a + 1) % m]! - guide[a % m]!) * f;
          const angle = (i / GUIDE_POINTS) * TAU;
          const x = cx + Math.cos(angle) * sample * radius;
          const y = cy + Math.sin(angle) * sample * radius;
          if (i === 0) builder.moveTo(x, y);
          else builder.lineTo(x, y);
        }
        builder.close();
        const path = builder.detach();
        const dash = Skia.PathEffect.MakeDash([3, 15], 0);
        paint.setStyle(PaintStyle.Stroke);
        paint.setStrokeWidth(6);
        paint.setStrokeCap(StrokeCap.Round);
        paint.setPathEffect(dash);
        paint.setColor(Skia.Color(guideColor));
        paint.setAlphaf(guideAlpha);
        canvas.drawPath(path, paint);
        paint.setPathEffect(null);
        disposeSkia(dash);
        disposeSkia(path);
      }
    }
    const picture = recorder.finishRecordingAsPicture();
    disposeSkia(recorder);
    return picture;
  } finally {
    disposeSkia(paint);
  }
}

export function StrokeCanvas({
  guide,
  guideCenterY,
  guideRadius,
  inkColor,
  guideColor,
  strokeWidth = 11,
  disabled = false,
  style,
  accessibilityLabel = 'ここに指で形を描く',
  onDrawingChange,
  onComplete,
  onReject,
}: StrokeCanvasProps) {
  const { theme } = useTheme();
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [version, setVersion] = useState(0);
  const pointsRef = useRef<StrokePoint[]>([]);
  const activeRef = useRef(false);
  const callbacksRef = useRef({ onDrawingChange, onComplete, onReject });
  callbacksRef.current = { onDrawingChange, onComplete, onReject };

  const outline = useMemo(() => guideOutlineOf(guide), [guide]);
  const ink = inkColor ?? theme.fg;
  const guideInk = guideColor ?? theme.fg;
  const guideAlpha = guideColor ? 1 : theme.dark ? 0.3 : 0.22;

  const picture = useMemo(
    () => buildStrokePicture({
      width: size.w,
      height: size.h,
      points: pointsRef.current,
      guide: outline,
      guideCenterY,
      guideRadius,
      inkColor: ink,
      guideColor: guideInk,
      guideAlpha,
      strokeWidth,
    }),
    [version, size.w, size.h, outline, guideCenterY, guideRadius, ink, guideInk, guideAlpha, strokeWidth],
  );
  useEffect(() => () => disposeSkia(picture), [picture]);

  const finish = useCallback((cancelled: boolean) => {
    if (!activeRef.current) return;
    activeRef.current = false;
    const points = pointsRef.current;
    pointsRef.current = [];
    callbacksRef.current.onDrawingChange?.(false);
    setVersion((v) => v + 1);
    if (cancelled) return;
    const problem = strokeProblem(points);
    if (problem) {
      callbacksRef.current.onReject?.(problem);
      return;
    }
    const shape = shapeFromStroke(points);
    if (!isValidOutline(shape.shape)) {
      callbacksRef.current.onReject?.(STROKE_TOO_SMALL_MESSAGE);
      return;
    }
    callbacksRef.current.onComplete?.({ shape, points });
  }, []);

  const onTouchesDown = useCallback((event: { allTouches: readonly { x: number; y: number }[] }) => {
    if (activeRef.current) return;
    const touch = event.allTouches[0];
    if (!touch) return;
    activeRef.current = true;
    pointsRef.current = [[touch.x, touch.y]];
    callbacksRef.current.onDrawingChange?.(true);
    setVersion((v) => v + 1);
  }, []);

  const onTouchesMove = useCallback((event: { allTouches: readonly { x: number; y: number }[] }) => {
    if (!activeRef.current) return;
    const touch = event.allTouches[0];
    if (!touch) return;
    const points = pointsRef.current;
    const last = points[points.length - 1];
    if (last && Math.hypot(touch.x - last[0], touch.y - last[1]) < 3) return;
    points.push([touch.x, touch.y]);
    setVersion((v) => v + 1);
  }, []);

  const onTouchesUp = useCallback(() => finish(false), [finish]);
  const onTouchesCancel = useCallback(() => finish(true), [finish]);
  const onFinalize = useCallback(() => {
    if (activeRef.current) finish(true);
  }, [finish]);

  const pan = usePanGesture({
    enabled: !disabled,
    runOnJS: true,
    minDistance: 0,
    maxPointers: 1,
    shouldCancelWhenOutside: false,
    onTouchesDown,
    onTouchesMove,
    onTouchesUp,
    onTouchesCancel,
    onFinalize,
  });

  const onLayout = useCallback((event: LayoutChangeEvent) => {
    const { width, height } = event.nativeEvent.layout;
    if (!(width > 0) || !(height > 0)) return;
    setSize((prev) => (prev.w === width && prev.h === height ? prev : { w: width, h: height }));
  }, []);

  return (
    <View style={[styles.root, style]} onLayout={onLayout}>
      <GestureDetector gesture={pan}>
        <View
          accessible
          accessibilityRole="image"
          accessibilityLabel={accessibilityLabel}
          accessibilityHint="指で一筆の形を描きます"
          collapsable={false}
          style={StyleSheet.absoluteFill}
        >
          {picture && size.w > 0 && size.h > 0 ? (
            <Canvas pointerEvents="none" accessible={false} accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
              style={{ width: size.w, height: size.h }}>
              <Picture picture={picture} />
            </Canvas>
          ) : null}
        </View>
      </GestureDetector>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
});
