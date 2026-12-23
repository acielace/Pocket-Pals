import Svg, { Circle, Ellipse, G, Path, Rect } from "react-native-svg";

import { colors } from "@/theme";

type IconProps = {
  size?: number;
  color?: string;
};

export function PawIcon({ size = 24, color = colors.foreground }: IconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <G fill={color}>
        <Ellipse cx="7.4" cy="7.9" rx="2.05" ry="2.6" />
        <Ellipse cx="16.6" cy="7.9" rx="2.05" ry="2.6" />
        <Ellipse cx="4.4" cy="12" rx="1.85" ry="2.35" />
        <Ellipse cx="19.6" cy="12" rx="1.85" ry="2.35" />
        <Path d="M12 10.3c-3.2 0-5.9 2.7-5.9 5.6 0 2.3 1.7 3.8 3.8 3.8 1 0 1.4-.3 2.1-.3s1.1.3 2.1.3c2.1 0 3.8-1.5 3.8-3.8 0-2.9-2.7-5.6-5.9-5.6z" />
      </G>
    </Svg>
  );
}

export function PlusIcon({ size = 24, color = "#FFFFFF" }: IconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path
        d="M12 5v14M5 12h14"
        stroke={color}
        strokeWidth={2.6}
        strokeLinecap="round"
      />
    </Svg>
  );
}

export function ChartIcon({ size = 24, color = colors.foreground }: IconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <G fill={color}>
        <Rect x="3.6" y="12" width="4" height="8.5" rx="1.4" />
        <Rect x="10" y="6.5" width="4" height="14" rx="1.4" />
        <Rect x="16.4" y="9.5" width="4" height="11" rx="1.4" />
      </G>
    </Svg>
  );
}

export function CameraIcon({ size = 24, color = colors.accent }: IconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path
        d="M4 8.6A2.6 2.6 0 0 1 6.6 6h1.1l1.2-1.7c.3-.4.8-.7 1.3-.7h3.6c.5 0 1 .3 1.3.7L16.3 6h1.1A2.6 2.6 0 0 1 20 8.6v7.8a2.6 2.6 0 0 1-2.6 2.6H6.6A2.6 2.6 0 0 1 4 16.4z"
        stroke={color}
        strokeWidth={1.8}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <Circle cx={12} cy={12.4} r={3.4} stroke={color} strokeWidth={1.8} />
    </Svg>
  );
}

export function PhotoIcon({ size = 24, color = colors.teal }: IconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Rect
        x={3.5}
        y={4.8}
        width={17}
        height={14.4}
        rx={2.6}
        stroke={color}
        strokeWidth={1.8}
      />
      <Circle cx={9} cy={9.8} r={1.6} fill={color} />
      <Path
        d="M4.2 17.2l4.5-4.3c.6-.6 1.6-.6 2.2 0l4.4 4.2"
        stroke={color}
        strokeWidth={1.8}
        strokeLinecap="round"
      />
      <Path
        d="M14.6 15.5l1.8-1.7c.6-.6 1.6-.6 2.2 0l1.6 1.5"
        stroke={color}
        strokeWidth={1.8}
        strokeLinecap="round"
      />
    </Svg>
  );
}

export function CloseIcon({ size = 24, color = colors.foreground }: IconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path
        d="M6 6l12 12M18 6L6 18"
        stroke={color}
        strokeWidth={2.4}
        strokeLinecap="round"
      />
    </Svg>
  );
}

export function CatIcon({ size = 24, color = colors.teal }: IconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Path
        d="M5.2 3.2c.5-.5 1.3-.4 1.7.1L9.6 6h4.8l2.7-2.7c.4-.5 1.2-.6 1.7-.1.3.3.4.7.4 1.1v7.2a7.2 7.2 0 0 1-7.2 7.2h0A7.2 7.2 0 0 1 4.8 11.5V4.3c0-.4.1-.8.4-1.1z"
        fill={color}
      />
    </Svg>
  );
}

export function DogIcon({ size = 24, color = colors.accent }: IconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <G fill={color}>
        <Circle cx={12} cy={12.2} r={6.4} />
        <Ellipse cx={5.4} cy={12} rx={2.2} ry={4.3} />
        <Ellipse cx={18.6} cy={12} rx={2.2} ry={4.3} />
      </G>
    </Svg>
  );
}

export function SoundOnIcon({ size = 24, color = "#FFFFFF" }: IconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path
        d="M4.5 9.5v5h3.2l4.3 3.6V5.9L7.7 9.5z"
        fill={color}
        stroke={color}
        strokeWidth={1.4}
        strokeLinejoin="round"
      />
      <Path
        d="M15.5 9a4.4 4.4 0 0 1 0 6M17.8 6.8a7.6 7.6 0 0 1 0 10.4"
        stroke={color}
        strokeWidth={1.8}
        strokeLinecap="round"
      />
    </Svg>
  );
}

export function SoundOffIcon({ size = 24, color = "#FFFFFF" }: IconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path
        d="M4.5 9.5v5h3.2l4.3 3.6V5.9L7.7 9.5z"
        fill={color}
        stroke={color}
        strokeWidth={1.4}
        strokeLinejoin="round"
      />
      <Path
        d="M15.6 9.8l4.6 4.6M20.2 9.8l-4.6 4.6"
        stroke={color}
        strokeWidth={1.9}
        strokeLinecap="round"
      />
    </Svg>
  );
}

export function MapPinIcon({ size = 24, color = colors.foreground }: IconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path
        d="M12 21.2c-4-3.6-6.8-7-6.8-10.6a6.8 6.8 0 0 1 13.6 0c0 3.6-2.8 7-6.8 10.6z"
        stroke={color}
        strokeWidth={1.8}
        strokeLinejoin="round"
      />
      <Circle cx={12} cy={10.4} r={2.5} stroke={color} strokeWidth={1.8} />
    </Svg>
  );
}

export function ArrowLeftIcon({ size = 24, color = colors.foreground }: IconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path d="M19 12H5.6" stroke={color} strokeWidth={2.2} strokeLinecap="round" />
      <Path
        d="M11.4 5.6L5 12l6.4 6.4"
        stroke={color}
        strokeWidth={2.2}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}

export function TrashIcon({ size = 24, color = colors.foreground }: IconProps) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
      <Path
        d="M4.5 6.5h15M9.5 6.5V4.9c0-.8.6-1.4 1.4-1.4h2.2c.8 0 1.4.6 1.4 1.4v1.6M6.6 6.5l.8 12.2c.1 1 .9 1.8 2 1.8h5.2c1.1 0 1.9-.8 2-1.8l.8-12.2"
        stroke={color}
        strokeWidth={1.8}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <Path
        d="M10 10.6v5.8M14 10.6v5.8"
        stroke={color}
        strokeWidth={1.8}
        strokeLinecap="round"
      />
    </Svg>
  );
}
