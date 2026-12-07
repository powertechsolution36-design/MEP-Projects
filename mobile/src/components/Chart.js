/*
 * The small pieces the Home screen draws its figures with.
 *
 * Owner request (7 Dec 2026): a more analytical Home screen, with
 * "bars and rings, drawn in the app". Drawn here with react-native-svg,
 * which the app already carries for its icons -- no new dependency, no
 * chart library, nothing to fetch.
 *
 * Every piece takes numbers that are already worked out. None of them
 * decides what a figure MEANS; that is done once, in HomeScreen, where
 * it can be read beside the rule it follows.
 */
import { View, Text, Pressable, StyleSheet } from 'react-native';
import Svg, { Circle, Path, G, Line } from 'react-native-svg';
import { colour, radius, type } from '../theme';

const n = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);

/* A piece that leads somewhere becomes pressable; one that does not
   stays a plain View, so nothing looks tappable unless it is. */
function Tap({ onPress, style, children }) {
  if (!onPress) return <View style={style}>{children}</View>;
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [style, pressed && styles.pressed]}>
      {children}
    </Pressable>
  );
}
const pct = (part, whole) => (n(whole) > 0 ? Math.max(0, Math.min(1, n(part) / n(whole))) : 0);

/** A labelled bar: the name, the bar, and the figure at the end. */
export function BarRow({ label, note, value, of, text, tone = 'brand', onPress }) {
  const w = pct(value, of);
  const fill = tone === 'ok' ? colour.ok : tone === 'warn' ? colour.warn : tone === 'muted' ? colour.muted : colour.brand;
  const body = (
    <>
      <View style={styles.barHead}>
        <Text style={styles.barLabel} numberOfLines={1}>{label}</Text>
        <Text style={[styles.barValue, { color: fill }]} numberOfLines={1}>{text}</Text>
      </View>
      <View style={styles.track}>
        <View style={[styles.fill, { width: `${(w * 100).toFixed(1)}%`, backgroundColor: fill }]} />
      </View>
      {note ? <Text style={styles.barNote} numberOfLines={1}>{note}</Text> : null}
    </>
  );
  /* A row that goes nowhere stays a plain row: nothing should look
     tappable unless it is. */
  if (!onPress) return <View style={styles.barRow}>{body}</View>;
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [styles.barRow, pressed && styles.pressed]}>
      {body}
    </Pressable>
  );
}

/**
 * One bar made of several parts, with its own key underneath. Used
 * where the parts add up to a whole worth seeing at once -- received
 * against due, or a service call's three states.
 */
export function Split({ parts, caption, onPress }) {
  const live = parts.filter((p) => n(p.value) > 0);
  const total = live.reduce((t, p) => t + n(p.value), 0);
  return (
    <View style={{ gap: 8 }}>
      <View style={styles.splitTrack}>
        {total === 0 ? <View style={[styles.fill, { width: '100%', backgroundColor: colour.lineSoft }]} /> : null}
        {live.map((p, i) => (
          <View
            key={p.label}
            style={{
              width: `${((n(p.value) / total) * 100).toFixed(2)}%`,
              backgroundColor: p.colour,
              borderTopLeftRadius: i === 0 ? radius.pill : 0,
              borderBottomLeftRadius: i === 0 ? radius.pill : 0,
              borderTopRightRadius: i === live.length - 1 ? radius.pill : 0,
              borderBottomRightRadius: i === live.length - 1 ? radius.pill : 0,
            }}
          />
        ))}
      </View>
      <View style={styles.keys}>
        {parts.map((p) => {
          const inner = (
            <>
              <View style={[styles.dot, { backgroundColor: p.colour }]} />
              <Text style={styles.keyText} numberOfLines={1}>
                {p.label} <Text style={styles.keyValue}>{p.text !== undefined ? p.text : n(p.value)}</Text>
              </Text>
            </>
          );
          if (!p.onPress) return <View key={p.label} style={styles.key}>{inner}</View>;
          return (
            <Pressable key={p.label} onPress={p.onPress} style={({ pressed }) => [styles.key, pressed && styles.pressed]}>
              {inner}
            </Pressable>
          );
        })}
      </View>
      {caption ? <Tap onPress={onPress}><Text style={styles.caption}>{caption}</Text></Tap> : null}
    </View>
  );
}

/** A ring with a figure in the middle. */
export function Ring({ value, of, big, small, size = 92, tone = 'brand', onPress }) {
  const r = (size - 12) / 2;
  const c = 2 * Math.PI * r;
  const done = pct(value, of);
  const fill = tone === 'ok' ? colour.ok : tone === 'warn' ? colour.warn : tone === 'danger' ? colour.danger : colour.brand;
  return (
    <Tap onPress={onPress} style={{ alignItems: 'center', gap: 6, width: size + 18 }}>
      <View>
        <Svg width={size} height={size}>
          <G rotation="-90" origin={`${size / 2}, ${size / 2}`}>
            <Circle cx={size / 2} cy={size / 2} r={r} stroke={colour.lineSoft} strokeWidth="9" fill="none" />
            <Circle
              cx={size / 2} cy={size / 2} r={r}
              stroke={fill} strokeWidth="9" fill="none" strokeLinecap="round"
              strokeDasharray={`${(c * done).toFixed(2)} ${c.toFixed(2)}`}
            />
          </G>
        </Svg>
        <View style={[StyleSheet.absoluteFill, { alignItems: 'center', justifyContent: 'center' }]}>
          <Text style={[styles.ringBig, { color: fill }]}>{big}</Text>
        </View>
      </View>
      {small ? <Text style={styles.ringSmall} numberOfLines={2}>{small}</Text> : null}
    </Tap>
  );
}

/** The five star rows, 5 at the top, as a rating is read. */
export function Stars({ rows, of, tone = 'brand', onPress }) {
  const fill = tone === 'ok' ? colour.ok : tone === 'danger' ? colour.danger : colour.brand;
  return (
    <View style={{ gap: 6 }}>
      {rows.map((r) => (
        <Tap key={r.stars} onPress={onPress} style={styles.starRow}>
          <Text style={styles.starLabel}>{'★'.repeat(r.stars)}<Text style={styles.starDim}>{'★'.repeat(5 - r.stars)}</Text></Text>
          <View style={styles.starTrack}>
            <View style={[styles.fill, { width: `${(pct(r.count, of) * 100).toFixed(1)}%`, backgroundColor: fill }]} />
          </View>
          <Text style={styles.starCount}>{r.count}</Text>
        </Tap>
      ))}
    </View>
  );
}

/**
 * A month-by-month line, with the months under it. Every point is a
 * real month -- a month nothing came in is a zero on the line, not a
 * gap, or the line would flatter a bad month by skipping it.
 */
export function Trend({ points, height = 96, format = String, tone = 'ok', onPress }) {
  const stroke = tone === 'ok' ? colour.ok : tone === 'warn' ? colour.warn : colour.brand;
  const vals = points.map((p) => n(p.value));
  const top = Math.max(1, ...vals);
  const W = 100;                      // drawn in a 0-100 box and stretched
  const H = height - 26;              // leaving room for the month labels
  const x = (i) => (points.length <= 1 ? W / 2 : (i / (points.length - 1)) * W);
  const y = (v) => H - (n(v) / top) * (H - 10) - 4;

  const line = points.map((p, i) => `${i === 0 ? 'M' : 'L'}${x(i).toFixed(2)},${y(p.value).toFixed(2)}`).join(' ');
  const area = `${line} L${W},${H} L0,${H} Z`;
  const last = points.length - 1;

  return (
    <Tap onPress={onPress} style={{ gap: 6 }}>
      <View style={{ height: H }}>
        <Svg width="100%" height={H} viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none">
          <Line x1="0" y1={H - 0.5} x2={W} y2={H - 0.5} stroke={colour.line} strokeWidth="0.6" />
          <Path d={area} fill={stroke} fillOpacity="0.12" />
          <Path d={line} stroke={stroke} strokeWidth="1.6" fill="none" vectorEffect="non-scaling-stroke" />
        </Svg>
        {/* The last point gets a dot, drawn square in its own box so the
            stretch above cannot turn it into an ellipse. */}
        {points.length ? (
          <View style={{ position: 'absolute', left: `${x(last)}%`, top: y(points[last].value) - 4, marginLeft: -4 }}>
            <Svg width="8" height="8"><Circle cx="4" cy="4" r="3.4" fill={stroke} /></Svg>
          </View>
        ) : null}
      </View>
      <View style={styles.trendAxis}>
        {points.map((p, i) => (
          <Text key={p.label} style={[styles.trendTick, i === last && { color: colour.text, fontWeight: '700' }]} numberOfLines={1}>
            {String(p.label).slice(0, 3)}
          </Text>
        ))}
      </View>
      <View style={styles.trendAxis}>
        {points.map((p, i) => (
          <Text key={p.label} style={[styles.trendVal, i === last && { color: stroke, fontWeight: '700' }]} numberOfLines={1}>
            {format(p.value)}
          </Text>
        ))}
      </View>
    </Tap>
  );
}

/** A heading inside a block, which opens what it heads. */
export function SubHead({ children, onPress }) {
  return (
    <Tap onPress={onPress} style={styles.subHeadRow}>
      <Text style={styles.subHead}>{children}</Text>
      {onPress ? <Text style={styles.subHeadGo}>›</Text> : null}
    </Tap>
  );
}

/** A block with a heading, so the screen reads as sections not soup. */
export function Block({ title, note, children, right, onPress }) {
  const head = (
    <View style={styles.blockHead}>
      <Text style={styles.blockTitle}>{title}</Text>
      {right ? <Text style={styles.blockRight}>{right}</Text> : null}
      {onPress ? <Text style={styles.blockGo}>›</Text> : null}
    </View>
  );
  const top = (
    <>
      {head}
      {note ? <Text style={styles.blockNote}>{note}</Text> : null}
    </>
  );
  return (
    <View style={styles.block}>
      {onPress
        ? <Pressable onPress={onPress} style={({ pressed }) => pressed && styles.pressed}>{top}</Pressable>
        : top}
      <View style={{ gap: 12 }}>{children}</View>
    </View>
  );
}

const styles = StyleSheet.create({
  block: {
    backgroundColor: colour.surface, borderRadius: radius.md,
    padding: 14, marginTop: 14, gap: 10,
  },
  blockHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  blockTitle: { ...type.title, color: colour.text, flex: 1 },
  blockRight: { ...type.small, color: colour.muted },
  blockGo: { ...type.title, color: colour.muted, marginLeft: 8, marginTop: -2 },
  subHeadRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  subHead: { ...type.small, color: colour.text, fontWeight: '700' },
  subHeadGo: { ...type.small, color: colour.muted },
  pressed: { opacity: 0.55 },
  blockNote: { ...type.tiny, color: colour.muted, lineHeight: 16, marginTop: -4 },

  barRow: { gap: 5 },
  barHead: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: 10 },
  barLabel: { ...type.small, color: colour.text, flex: 1 },
  barValue: { ...type.small, fontWeight: '700' },
  barNote: { ...type.tiny, color: colour.muted },
  track: { height: 8, borderRadius: radius.pill, backgroundColor: colour.lineSoft, overflow: 'hidden' },
  fill: { height: '100%', borderRadius: radius.pill },

  splitTrack: { height: 12, borderRadius: radius.pill, backgroundColor: colour.lineSoft, overflow: 'hidden', flexDirection: 'row' },
  keys: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  key: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  dot: { width: 9, height: 9, borderRadius: 5 },
  keyText: { ...type.tiny, color: colour.muted },
  keyValue: { color: colour.text, fontWeight: '700' },
  caption: { ...type.tiny, color: colour.muted, lineHeight: 16 },

  ringBig: { fontSize: 17, fontWeight: '700' },
  ringSmall: { ...type.tiny, color: colour.muted, textAlign: 'center' },

  starRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  starLabel: { fontSize: 11, color: colour.warn, width: 62, letterSpacing: 0.5 },
  starDim: { color: colour.line },
  starTrack: { flex: 1, height: 7, borderRadius: radius.pill, backgroundColor: colour.lineSoft, overflow: 'hidden' },
  starCount: { ...type.tiny, color: colour.text, fontWeight: '700', width: 18, textAlign: 'right' },
  trendAxis: { flexDirection: 'row', justifyContent: 'space-between' },
  trendTick: { ...type.tiny, color: colour.muted, flex: 1, textAlign: 'center' },
  trendVal: { fontSize: 9.5, color: colour.muted, flex: 1, textAlign: 'center' },
});
