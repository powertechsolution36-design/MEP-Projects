/*
 * The tab icons. Line drawings on a 24 grid, the same family as the
 * web app's sidebar icons so the two feel like one product.
 */
import Svg, { Path, Circle } from 'react-native-svg';
import { colour } from '../theme';

const D = {
  home: 'M4 11 12 4l8 7M6 10v9h12v-9',
  list: 'M4 7h16M4 12h16M4 17h10',
  layers: 'M12 3.8 20 8l-8 4.2L4 8ZM4 13l8 4.2L20 13',
  box: 'M12 3.8 20 8v8l-8 4.2L4 16V8ZM4 8l8 4.2L20 8M12 12.2v8',
  money: 'M4.4 6.6h15.2a1 1 0 0 1 1 1v8.8a1 1 0 0 1-1 1H4.4a1 1 0 0 1-1-1V7.6a1 1 0 0 1 1-1ZM3.4 10.2h17.2M6.6 14h3',
  wrench: 'M14.6 5.6a3.8 3.8 0 0 0 4.8 4.8l-9 9-4.8-4.8Z',
  truck: 'M3.4 7.4h9.4v9.2H3.4ZM12.8 10.4h3.6l3.2 3v3.2h-6.8M7.4 18.4a1.6 1.6 0 1 0 0-3.2 1.6 1.6 0 0 0 0 3.2ZM16.6 18.4a1.6 1.6 0 1 0 0-3.2 1.6 1.6 0 0 0 0 3.2Z',
  tick: 'M5 5.4h14a.8.8 0 0 1 .8.8v12.4a.8.8 0 0 1-.8.8H5a.8.8 0 0 1-.8-.8V6.2A.8.8 0 0 1 5 5.4ZM8 12l2.6 2.6L16 9.2',
  out: 'M12 16.4V5.2M8.4 8.6 12 5l3.6 3.6M4.6 15v4a1 1 0 0 0 1 1h12.8a1 1 0 0 0 1-1v-4',
  refresh: 'M4.6 12a7.4 7.4 0 0 1 12.6-5.3l2 2M19.4 12a7.4 7.4 0 0 1-12.6 5.3l-2-2M19.2 4.4v4.3h-4.3M4.8 19.6v-4.3h4.3',
  bank: 'M4 9.6 12 5l8 4.6M6 11v7M12 11v7M18 11v7M4 20h16',
  clock: 'M12 4.6a7.4 7.4 0 1 1 0 14.8 7.4 7.4 0 0 1 0-14.8ZM12 8v4.4l3 1.8',
  chart: 'M5 19V9M10 19V5M15 19v-7M20 19v-4',
  /* Added 3 Dec 2026 so the More screen does not use one drawing for four
     different things -- four ticks and three sets of lines told nobody
     anything apart. */
  doc: 'M6.4 3.6h7.2l4 4v12.8H6.4ZM13.6 3.6v4h4',
  trophy: 'M8 4.4h8v4a4 4 0 0 1-8 0ZM8 5.6H5.4v1.2A2.6 2.6 0 0 0 8 9.4M16 5.6h2.6v1.2A2.6 2.6 0 0 1 16 9.4M10.4 12.4h3.2l-.4 3.6h-2.4ZM8.4 19.6h7.2',
  cross: 'M12 4.6a7.4 7.4 0 1 1 0 14.8 7.4 7.4 0 0 1 0-14.8ZM9.2 9.2l5.6 5.6M14.8 9.2l-5.6 5.6',
  rupee: 'M8 5.4h8M8 9h8M15 5.4c0 3.2-2.4 4.8-5.6 4.8h-1.4l7 8.4',
  'in': 'M12 5.2v11.2M8.4 13l3.6 3.4 3.6-3.4M4.6 15v4a1 1 0 0 0 1 1h12.8a1 1 0 0 0 1-1v-4',
  tag: 'M4.6 11.4V5.2a.6.6 0 0 1 .6-.6h6.2l8 8-6.8 6.8ZM8.2 8.2h.01',
  people: 'M9 11.4a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM3.6 19.4c0-3 2.4-4.8 5.4-4.8s5.4 1.8 5.4 4.8M15.4 5.8a3 3 0 0 1 0 5.8M16.8 14.9c2.1.4 3.6 2 3.6 4.5',
  dots: '',
  user: '',
};

export default function NavIcon({ name, focused, size = 22, colour: ink }) {
  const stroke = ink || (focused ? colour.brand : '#8b94a3');
  if (name === 'user') {
    return (
      <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
        <Circle cx="12" cy="8" r="3.2" stroke={stroke} strokeWidth="1.7" />
        <Path d="M5 20a7 7 0 0 1 14 0" stroke={stroke} strokeWidth="1.7" strokeLinecap="round" />
      </Svg>
    );
  }
  if (name === 'dots') {
    return (
      <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
        <Circle cx="5" cy="12" r="1.7" fill={stroke} />
        <Circle cx="12" cy="12" r="1.7" fill={stroke} />
        <Circle cx="19" cy="12" r="1.7" fill={stroke} />
      </Svg>
    );
  }
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path d={D[name] || D.list} stroke={stroke} strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
    </Svg>
  );
}
