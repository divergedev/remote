import React, { useMemo, useState } from 'react';
import {
  Image,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type GestureResponderEvent,
  type LayoutChangeEvent,
} from 'react-native';
import { bytesToBase64, isSafeHttpUrl } from '@divergedev/remote-core';
import type { RunArtifact } from '../gen/converge/v1/studio_pb';
import { useTheme } from '@divergedev/remote-core';
import {
  clampPercent,
  computeContainedImageRect,
  formatAnchorRef,
  mapTapToContainedImagePercent,
} from '@divergedev/remote-core';

export { clampPercent, formatAnchorRef, mapTapToContainedImagePercent };

export interface DomMapElement {
  id?: string;
  selector: string;
  label?: string;
  role?: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface VisualAnnotationPin {
  id: string;
  number: number;
  x: number;
  y: number;
  body: string;
  author?: string;
  resolved?: boolean;
  elementLabel?: string;
}

export interface AnnotateScreenshotInput {
  missionId: string;
  workflowId: string;
  anchorRef: string;
  body: string;
  alsoSteer: boolean;
  expectedHeadSha: string;
  elementSelector?: string;
  elementLabel?: string;
}

export interface VisualComparatorProps {
  workflowId: string;
  missionId?: string;
  previewUrl?: string;
  expectedHeadSha?: string;
  designSpecArtifact?: RunArtifact;
  previewArtifact?: RunArtifact;
  domMapArtifact?: RunArtifact;
  existingAnnotations?: readonly VisualAnnotationPin[];
  canSteerTask?: boolean;
  loading: boolean;
  onAnnotateScreenshot?: (input: AnnotateScreenshotInput) => Promise<void>;
}

const ZOOM_LEVELS = [1, 1.5, 2] as const;

export function isRasterArtifact(art?: RunArtifact): art is RunArtifact {
  return Boolean(art && (art.contentType === 'image/png' || art.contentType === 'image/webp'));
}

export function decodeUtf8Bytes(data: Uint8Array): string {
  if (typeof TextDecoder !== 'undefined') {
    return new TextDecoder('utf-8').decode(data);
  }
  let out = '';
  for (let i = 0; i < data.length; i += 1) {
    out += String.fromCharCode(data[i] ?? 0);
  }
  return out;
}

/**
 * Parses an optional Playwright DOM-map sidecar (`application/json`) containing
 * percentage-normalized bounding boxes for client-side click hit-testing.
 */
export function parseDomMapArtifact(art?: RunArtifact): DomMapElement[] {
  if (!art || !art.data || art.data.length === 0) {
    return [];
  }
  if (!art.contentType.toLowerCase().includes('json')) {
    return [];
  }
  try {
    const parsed = JSON.parse(decodeUtf8Bytes(art.data)) as unknown;
    const rawList = Array.isArray(parsed)
      ? parsed
      : parsed && typeof parsed === 'object' && Array.isArray((parsed as { elements?: unknown }).elements)
        ? (parsed as { elements: unknown[] }).elements
        : [];
    const out: DomMapElement[] = [];
    for (const item of rawList) {
      if (!item || typeof item !== 'object') continue;
      const rec = item as Record<string, unknown>;
      const selector = typeof rec.selector === 'string' ? rec.selector.trim() : '';
      const x = Number(rec.x);
      const y = Number(rec.y);
      const width = Number(rec.width);
      const height = Number(rec.height);
      if (!selector || !Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(width) || !Number.isFinite(height)) {
        continue;
      }
      if (width <= 0 || height <= 0) continue;
      out.push({
        id: typeof rec.id === 'string' ? rec.id : undefined,
        selector,
        label: typeof rec.label === 'string' ? rec.label : undefined,
        role: typeof rec.role === 'string' ? rec.role : undefined,
        x,
        y,
        width,
        height,
      });
    }
    return out;
  } catch {
    return [];
  }
}

/**
 * Returns the smallest-area DOM element whose percentage box contains (xPct, yPct).
 */
export function hitTestDomMap(
  elements: readonly DomMapElement[],
  xPct: number,
  yPct: number,
): DomMapElement | null {
  let best: DomMapElement | null = null;
  let bestArea = Number.POSITIVE_INFINITY;
  for (const el of elements) {
    if (xPct >= el.x && xPct <= el.x + el.width && yPct >= el.y && yPct <= el.y + el.height) {
      const area = el.width * el.height;
      if (area < bestArea) {
        best = el;
        bestArea = area;
      }
    }
  }
  return best;
}

export function extractRelativePointerCoords(
  e: GestureResponderEvent,
): { x: number; y: number } {
  const native = e.nativeEvent as GestureResponderEvent['nativeEvent'] & {
    clientX?: number;
    clientY?: number;
  };
  if (Platform.OS === 'web') {
    const target = e.currentTarget as unknown as {
      getBoundingClientRect?: () => { left: number; top: number };
    } | null;
    if (
      target &&
      typeof target.getBoundingClientRect === 'function' &&
      typeof native.clientX === 'number' &&
      typeof native.clientY === 'number'
    ) {
      const rect = target.getBoundingClientRect();
      return {
        x: native.clientX - rect.left,
        y: native.clientY - rect.top,
      };
    }
  }
  return {
    x: native.locationX ?? 0,
    y: native.locationY ?? 0,
  };
}

export function VisualComparator({
  workflowId,
  missionId = '',
  previewUrl = '',
  expectedHeadSha = '',
  designSpecArtifact,
  previewArtifact,
  domMapArtifact,
  existingAnnotations = [],
  canSteerTask = false,
  loading,
  onAnnotateScreenshot,
}: VisualComparatorProps) {
  const theme = useTheme();
  const [compareMode, setCompareMode] = useState<'side-by-side' | 'split'>('side-by-side');
  const [zoom, setZoom] = useState<(typeof ZOOM_LEVELS)[number]>(1);
  const [splitPct, setSplitPct] = useState(50);
  const [pinX, setPinX] = useState(50);
  const [pinY, setPinY] = useState(50);
  const [pinPlaced, setPinPlaced] = useState(false);
  const [selectedPinId, setSelectedPinId] = useState<string | null>(null);
  const [noteBody, setNoteBody] = useState('');
  const [alsoSteer, setAlsoSteer] = useState(false);
  const [stageSize, setStageSize] = useState({ width: 0, height: 0 });
  const [previewNatural, setPreviewNatural] = useState({ width: 0, height: 0 });
  const [splitSize, setSplitSize] = useState({ width: 0, height: 0 });

  const domElements = useMemo(() => parseDomMapArtifact(domMapArtifact), [domMapArtifact]);
  const matchedElement = useMemo(
    () => (pinPlaced && domElements.length > 0 ? hitTestDomMap(domElements, pinX, pinY) : null),
    [domElements, pinPlaced, pinX, pinY],
  );
  const matchedElementSummary = matchedElement
    ? [matchedElement.role, matchedElement.label ? `"${matchedElement.label}"` : '']
        .filter(Boolean)
        .join(' ') || matchedElement.selector
    : '';

  const hasDesign = isRasterArtifact(designSpecArtifact);
  const hasPreview = isRasterArtifact(previewArtifact);
  const previewSrc = useMemo(
    () =>
      isRasterArtifact(previewArtifact)
        ? `data:${previewArtifact.contentType};base64,${bytesToBase64(previewArtifact.data)}`
        : '',
    [previewArtifact?.artifactId, previewArtifact?.sha256, previewArtifact?.data],
  );
  const designSrc = useMemo(
    () =>
      isRasterArtifact(designSpecArtifact)
        ? `data:${designSpecArtifact.contentType};base64,${bytesToBase64(designSpecArtifact.data)}`
        : '',
    [designSpecArtifact?.artifactId, designSpecArtifact?.sha256, designSpecArtifact?.data],
  );

  const anchorRef = formatAnchorRef(previewArtifact?.artifactId, pinX, pinY);
  const baseStageHeight = Platform.OS === 'web' ? 480 : 220;
  const scaledStageHeight = Math.round(baseStageHeight * zoom);

  const handleStageLayout = (e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    setStageSize({ width, height });
  };

  const handleStagePress = (e: GestureResponderEvent) => {
    if (stageSize.width <= 0 || stageSize.height <= 0) {
      return;
    }
    const coords = extractRelativePointerCoords(e);
    const { x, y } = mapTapToContainedImagePercent(
      coords.x,
      coords.y,
      stageSize.width,
      stageSize.height,
      previewNatural.width,
      previewNatural.height,
    );
    setPinX(x);
    setPinY(y);
    setPinPlaced(true);
    setSelectedPinId(null);
  };

  const handleSplitPress = (e: GestureResponderEvent) => {
    if (splitSize.width <= 0 || splitSize.height <= 0) {
      return;
    }
    const coords = extractRelativePointerCoords(e);
    const { x, y } = mapTapToContainedImagePercent(
      coords.x,
      coords.y,
      splitSize.width,
      splitSize.height,
      previewNatural.width,
      previewNatural.height,
    );
    setPinX(x);
    setPinY(y);
    setPinPlaced(true);
    setSelectedPinId(null);
  };

  const toPinPosition = (x: number, y: number, containerW: number, containerH: number) => {
    const rect = computeContainedImageRect(
      containerW,
      containerH,
      previewNatural.width,
      previewNatural.height,
    );
    if (rect.width > 0 && rect.height > 0) {
      return {
        left: rect.left + (x / 100) * rect.width,
        top: rect.top + (y / 100) * rect.height,
      };
    }
    return {
      left: `${x}%` as const,
      top: `${y}%` as const,
    };
  };

  const pinStyle = toPinPosition(pinX, pinY, stageSize.width, stageSize.height);
  const splitPinStyle = toPinPosition(pinX, pinY, splitSize.width, splitSize.height);

  const handleSubmit = async () => {
    const trimmed = noteBody.trim();
    if (!onAnnotateScreenshot || !trimmed) {
      return;
    }
    const payload: AnnotateScreenshotInput = {
      missionId,
      workflowId,
      anchorRef,
      body: trimmed,
      alsoSteer: alsoSteer && canSteerTask,
      expectedHeadSha,
    };
    if (matchedElement) {
      payload.elementSelector = matchedElement.selector;
      if (matchedElement.label) {
        payload.elementLabel = matchedElement.label;
      }
    }
    await onAnnotateScreenshot(payload);
    setNoteBody('');
  };

  return (
    <View
      accessibilityLabel="Visual comparator and screenshot annotation"
      style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}
    >
      <View style={styles.headerRow}>
        <Text style={[styles.sectionHeading, { color: theme.text }]}>Visual Comparator</Text>
        <View style={styles.actionRow}>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ selected: compareMode === 'side-by-side' }}
            onPress={() => setCompareMode('side-by-side')}
            style={[
              styles.modeBtn,
              {
                borderColor: compareMode === 'side-by-side' ? theme.primary : theme.border,
                backgroundColor: compareMode === 'side-by-side' ? theme.primary : theme.surfaceAlt,
              },
            ]}
          >
            <Text
              style={{
                color: compareMode === 'side-by-side' ? theme.primaryText : theme.text,
                fontSize: 12,
                fontWeight: '600',
              }}
            >
              Side-by-Side
            </Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ selected: compareMode === 'split' }}
            onPress={() => setCompareMode('split')}
            style={[
              styles.modeBtn,
              {
                borderColor: compareMode === 'split' ? theme.primary : theme.border,
                backgroundColor: compareMode === 'split' ? theme.primary : theme.surfaceAlt,
              },
            ]}
          >
            <Text
              style={{
                color: compareMode === 'split' ? theme.primaryText : theme.text,
                fontSize: 12,
                fontWeight: '600',
              }}
            >
              Split
            </Text>
          </Pressable>
          {ZOOM_LEVELS.map((level) => (
            <Pressable
              key={level}
              accessibilityRole="button"
              accessibilityLabel={`Zoom preview to ${level}x`}
              accessibilityState={{ selected: zoom === level }}
              onPress={() => setZoom(level)}
              style={[
                styles.stepBtn,
                {
                  borderColor: zoom === level ? theme.primary : theme.border,
                  backgroundColor: zoom === level ? theme.surfaceAlt : theme.surface,
                },
              ]}
            >
              <Text
                style={{
                  color: zoom === level ? theme.primary : theme.textMuted,
                  fontSize: 12,
                  fontWeight: '700',
                }}
              >
                {level}x
              </Text>
            </Pressable>
          ))}
          {isSafeHttpUrl(previewUrl) ? (
            <Pressable
              accessibilityRole="link"
              onPress={() => void Linking.openURL(previewUrl)}
              style={[styles.modeBtn, { borderColor: theme.border, backgroundColor: theme.surfaceAlt }]}
            >
              <Text style={{ color: theme.primary, fontSize: 12, fontWeight: '600' }}>
                Open Live Preview ↗
              </Text>
            </Pressable>
          ) : null}
        </View>
      </View>

      {compareMode === 'split' && hasDesign && hasPreview ? (
        <View style={{ gap: 8 }}>
          <View style={styles.splitControls}>
            <Text style={[styles.meta, { color: theme.textMuted }]}>Split Position ({splitPct}%)</Text>
            <View style={styles.actionRow}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Decrease split position by 10 percent"
                onPress={() => setSplitPct((p) => clampPercent(p - 10, 10, 90))}
                style={[styles.stepBtn, { borderColor: theme.border }]}
              >
                <Text style={{ color: theme.text, fontWeight: '700' }}>-10%</Text>
              </Pressable>
              <TextInput
                value={String(splitPct)}
                keyboardType="numeric"
                accessibilityLabel="Split position percentage"
                onChangeText={(t) => setSplitPct(clampPercent(Number.parseInt(t, 10), 10, 90))}
                style={[styles.numInput, { borderColor: theme.border, color: theme.text }]}
              />
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Increase split position by 10 percent"
                onPress={() => setSplitPct((p) => clampPercent(p + 10, 10, 90))}
                style={[styles.stepBtn, { borderColor: theme.border }]}
              >
                <Text style={{ color: theme.text, fontWeight: '700' }}>+10%</Text>
              </Pressable>
            </View>
          </View>
          <ScrollView horizontal={zoom > 1} contentContainerStyle={zoom > 1 ? { minWidth: `${Math.round(zoom * 100)}%` } : { flex: 1 }}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Tap split preview to place coordinate pin"
              onLayout={(e) => setSplitSize({ width: e.nativeEvent.layout.width, height: e.nativeEvent.layout.height })}
              onPress={handleSplitPress}
              style={[
                styles.splitFrame,
                {
                  borderColor: theme.border,
                  height: scaledStageHeight,
                },
              ]}
            >
              <Image
                source={{ uri: previewSrc }}
                resizeMode="contain"
                onLoad={(e) => {
                  const src = e.nativeEvent.source;
                  if (src?.width > 0 && src?.height > 0) {
                    setPreviewNatural({ width: src.width, height: src.height });
                  }
                }}
                accessibilityLabel={`${previewArtifact.name || previewArtifact.artifactId} preview render for ${workflowId}`}
                style={[styles.splitImage, { height: scaledStageHeight }]}
              />
              <View style={[styles.splitOverlay, { width: `${splitPct}%`, borderRightColor: theme.primary }]}>
                <Image
                  source={{ uri: designSrc }}
                  resizeMode="contain"
                  accessibilityLabel={`${designSpecArtifact.name || designSpecArtifact.artifactId} pinned design spec`}
                  style={[
                    styles.splitImage,
                    { height: scaledStageHeight },
                    splitSize.width > 0 ? { width: splitSize.width } : undefined,
                  ]}
                />
              </View>
              {existingAnnotations.map((ann) => (
                <View
                  key={ann.id}
                  style={[
                    styles.numberedPin,
                    toPinPosition(ann.x, ann.y, splitSize.width, splitSize.height),
                    {
                      backgroundColor: selectedPinId === ann.id ? theme.primary : theme.warn,
                      borderColor: '#ffffff',
                    },
                  ]}
                >
                  <Text style={styles.numberedPinText}>{ann.number}</Text>
                </View>
              ))}
              {pinPlaced ? (
                <View
                  style={[
                    styles.pin,
                    splitPinStyle,
                    {
                      backgroundColor: theme.danger,
                      borderColor: '#ffffff',
                    },
                  ]}
                />
              ) : null}
            </Pressable>
          </ScrollView>
        </View>
      ) : (
        <View style={styles.grid}>
          <View style={[styles.pane, { borderColor: theme.border, backgroundColor: theme.surfaceAlt }]}>
            <Text style={[styles.paneTitle, { color: theme.text }]}>Design Spec</Text>
            {hasDesign ? (
              <View style={{ gap: 6 }}>
                <Image
                  source={{ uri: designSrc }}
                  resizeMode="contain"
                  accessibilityLabel={`${designSpecArtifact.name || designSpecArtifact.artifactId} pinned design spec`}
                  style={styles.artifactImg}
                />
                <Text style={[styles.meta, { color: theme.textMuted }]}>
                  {designSpecArtifact.name} ({designSpecArtifact.contentType})
                </Text>
              </View>
            ) : (
              <Text style={[styles.meta, { color: theme.textMuted }]}>
                No Design Spec raster pinned yet. Load a PNG or WebP Design Spec to compare visually.
              </Text>
            )}
          </View>

          <View style={[styles.pane, { borderColor: theme.border, backgroundColor: theme.surfaceAlt }]}>
            <Text style={[styles.paneTitle, { color: theme.text }]}>Preview Capture</Text>
            {hasPreview ? (
              <View style={{ gap: 6 }}>
                <ScrollView horizontal={zoom > 1} contentContainerStyle={zoom > 1 ? { minWidth: `${Math.round(zoom * 100)}%` } : { flex: 1 }}>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Tap preview screenshot to place coordinate pin"
                    onLayout={handleStageLayout}
                    onPress={handleStagePress}
                    style={[styles.stage, { minHeight: scaledStageHeight }]}
                  >
                    <Image
                      source={{ uri: previewSrc }}
                      resizeMode="contain"
                      onLoad={(e) => {
                        const src = e.nativeEvent.source;
                        if (src?.width > 0 && src?.height > 0) {
                          setPreviewNatural({ width: src.width, height: src.height });
                        }
                      }}
                      accessibilityLabel={`${previewArtifact.name || previewArtifact.artifactId} screenshot for run ${workflowId}`}
                      style={[styles.artifactImg, { height: scaledStageHeight }]}
                    />
                    {existingAnnotations.map((ann) => (
                      <View
                        key={ann.id}
                        style={[
                          styles.numberedPin,
                          toPinPosition(ann.x, ann.y, stageSize.width, stageSize.height),
                          {
                            backgroundColor: selectedPinId === ann.id ? theme.primary : theme.warn,
                            borderColor: '#ffffff',
                          },
                        ]}
                      >
                        <Text style={styles.numberedPinText}>{ann.number}</Text>
                      </View>
                    ))}
                    {pinPlaced ? (
                      <View
                        style={[
                          styles.pin,
                          pinStyle,
                          {
                            backgroundColor: theme.danger,
                            borderColor: '#ffffff',
                          },
                        ]}
                      />
                    ) : null}
                  </Pressable>
                </ScrollView>
                <Text style={[styles.meta, { color: theme.textMuted }]}>
                  {previewArtifact.name} ({previewArtifact.contentType}, SHA-256: {previewArtifact.sha256 || 'n/a'})
                </Text>
              </View>
            ) : (
              <Text style={[styles.meta, { color: theme.textMuted }]}>
                Load a PNG or WebP artifact above to inspect and annotate coordinates.
              </Text>
            )}
          </View>
        </View>
      )}

      {existingAnnotations.length > 0 ? (
        <View style={[styles.formCard, { borderColor: theme.border, backgroundColor: theme.surfaceAlt }]}>
          <Text style={[styles.paneTitle, { color: theme.text }]}>
            Pinned Threads ({existingAnnotations.length})
          </Text>
          {existingAnnotations.map((ann) => {
            const selected = selectedPinId === ann.id;
            return (
              <Pressable
                key={ann.id}
                accessibilityRole="button"
                accessibilityState={{ selected }}
                onPress={() => {
                  setSelectedPinId(ann.id);
                  setPinX(clampPercent(ann.x));
                  setPinY(clampPercent(ann.y));
                  setPinPlaced(true);
                }}
                style={[
                  styles.threadItem,
                  {
                    borderColor: selected ? theme.primary : theme.border,
                    backgroundColor: theme.surface,
                  },
                ]}
              >
                <View style={[styles.numberedPinBadge, { backgroundColor: selected ? theme.primary : theme.warn }]}>
                  <Text style={styles.numberedPinText}>{ann.number}</Text>
                </View>
                <View style={{ flex: 1, gap: 2 }}>
                  <Text style={{ color: theme.text, fontSize: 13 }}>{ann.body}</Text>
                  <Text style={[styles.meta, { color: theme.textMuted }]}>
                    {ann.author ? `${ann.author} · ` : ''}({ann.x}%, {ann.y}%)
                    {ann.elementLabel ? ` · ${ann.elementLabel}` : ''}
                    {ann.resolved ? ' · Resolved' : ''}
                  </Text>
                </View>
              </Pressable>
            );
          })}
        </View>
      ) : null}

      {onAnnotateScreenshot ? (
        <View style={[styles.formCard, { borderColor: theme.border, backgroundColor: theme.surfaceAlt }]}>
          <Text style={[styles.paneTitle, { color: theme.text }]}>Click-to-Annotate Steering</Text>
          <Text style={[styles.meta, { color: theme.textMuted }]}>
            Tap the preview image or enter percentage coordinates to anchor feedback at {anchorRef}.
          </Text>
          {matchedElement ? (
            <View
              accessibilityLabel={`Matched DOM element ${matchedElementSummary}`}
              style={[styles.elementPill, { borderColor: theme.primary, backgroundColor: theme.surface }]}
            >
              <Text style={{ color: theme.primary, fontSize: 12, fontWeight: '600' }}>
                Target: {matchedElementSummary} ({matchedElement.selector})
              </Text>
            </View>
          ) : null}

          <View style={styles.coordRow}>
            <View style={styles.coordField}>
              <Text style={[styles.meta, { color: theme.text }]}>Pin X (%)</Text>
              <TextInput
                value={String(pinX)}
                keyboardType="numeric"
                accessibilityLabel="Pin X percent"
                onChangeText={(t) => {
                  setPinX(clampPercent(Number.parseInt(t, 10) || 0));
                  setPinPlaced(true);
                }}
                style={[styles.numInput, { borderColor: theme.border, backgroundColor: theme.surface, color: theme.text }]}
              />
            </View>
            <View style={styles.coordField}>
              <Text style={[styles.meta, { color: theme.text }]}>Pin Y (%)</Text>
              <TextInput
                value={String(pinY)}
                keyboardType="numeric"
                accessibilityLabel="Pin Y percent"
                onChangeText={(t) => {
                  setPinY(clampPercent(Number.parseInt(t, 10) || 0));
                  setPinPlaced(true);
                }}
                style={[styles.numInput, { borderColor: theme.border, backgroundColor: theme.surface, color: theme.text }]}
              />
            </View>
            <Pressable
              accessibilityRole="button"
              onPress={() => setPinPlaced(true)}
              style={[styles.modeBtn, { borderColor: theme.border, backgroundColor: theme.surface }]}
            >
              <Text style={{ color: theme.text, fontWeight: '600', fontSize: 12 }}>Place Pin</Text>
            </Pressable>
          </View>

          <TextInput
            value={noteBody}
            onChangeText={setNoteBody}
            placeholder="Align primary button spacing to match design spec..."
            placeholderTextColor={theme.textMuted}
            accessibilityLabel="Screenshot Annotation / Fix Note"
            style={[styles.input, { borderColor: theme.border, backgroundColor: theme.surface, color: theme.text }]}
          />

          <View style={styles.actionRow}>
            <Pressable
              accessibilityRole="checkbox"
              accessibilityState={{ checked: alsoSteer, disabled: !canSteerTask }}
              aria-checked={alsoSteer}
              disabled={!canSteerTask}
              onPress={() => setAlsoSteer((prev) => !prev)}
              style={[styles.checkboxRow, { opacity: canSteerTask ? 1 : 0.5 }]}
            >
              <View
                style={[
                  styles.checkboxBox,
                  {
                    borderColor: alsoSteer ? theme.primary : theme.border,
                    backgroundColor: alsoSteer ? theme.primary : theme.surface,
                  },
                ]}
              >
                {alsoSteer ? (
                  <Text style={{ color: theme.primaryText, fontSize: 11, fontWeight: '700' }}>✓</Text>
                ) : null}
              </View>
              <Text style={{ color: theme.text, fontSize: 13 }}>Also steer active task</Text>
            </Pressable>

            <Pressable
              accessibilityRole="button"
              disabled={loading || !noteBody.trim()}
              onPress={() => void handleSubmit()}
              style={[
                styles.primaryBtn,
                { backgroundColor: loading || !noteBody.trim() ? theme.border : theme.primary },
              ]}
            >
              <Text style={{ color: theme.primaryText, fontWeight: '700', fontSize: 13 }}>
                Annotate Screenshot
              </Text>
            </Pressable>
          </View>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
    gap: 10,
  },
  headerRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  sectionHeading: {
    fontSize: 15,
    fontWeight: '700',
  },
  actionRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 8,
  },
  modeBtn: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  stepBtn: {
    borderWidth: 1,
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  meta: {
    fontSize: 12,
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
  },
  pane: {
    flex: 1,
    minWidth: 240,
    borderWidth: 1,
    borderRadius: 10,
    padding: 10,
    gap: 8,
  },
  paneTitle: {
    fontSize: 13,
    fontWeight: '700',
  },
  stage: {
    position: 'relative',
    width: '100%',
    minHeight: 160,
    justifyContent: 'center',
  },
  artifactImg: {
    width: '100%',
    height: 220,
  },
  pin: {
    position: 'absolute',
    width: 14,
    height: 14,
    marginLeft: -7,
    marginTop: -7,
    borderRadius: 7,
    borderWidth: 2,
  },
  numberedPin: {
    position: 'absolute',
    width: 22,
    height: 22,
    marginLeft: -11,
    marginTop: -11,
    borderRadius: 11,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  numberedPinBadge: {
    width: 22,
    height: 22,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  numberedPinText: {
    color: '#ffffff',
    fontSize: 11,
    fontWeight: '700',
  },
  threadItem: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    borderWidth: 1,
    borderRadius: 8,
    padding: 8,
  },
  elementPill: {
    alignSelf: 'flex-start',
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  splitControls: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  splitFrame: {
    position: 'relative',
    width: '100%',
    height: 240,
    borderWidth: 1,
    borderRadius: 10,
    overflow: 'hidden',
  },
  splitImage: {
    width: '100%',
    height: 240,
  },
  splitOverlay: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
    overflow: 'hidden',
    borderRightWidth: 2,
  },
  formCard: {
    borderWidth: 1,
    borderRadius: 10,
    padding: 10,
    gap: 8,
  },
  coordRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'flex-end',
    gap: 10,
  },
  coordField: {
    gap: 4,
  },
  numInput: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
    width: 72,
    fontSize: 13,
  },
  input: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    fontSize: 13,
  },
  checkboxRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  checkboxBox: {
    width: 18,
    height: 18,
    borderWidth: 1,
    borderRadius: 4,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryBtn: {
    borderRadius: 8,
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
});
