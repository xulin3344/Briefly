/**
 * Cross-platform Warm Editorial Design Tokens shared across:
 * - Web (CSS custom properties via Tailwind v4)
 * - WeChat Mini Program (Taro 4 styles)
 * - Mobile App (React Native / HarmonyOS StyleSheet)
 */

export type ThemeMode = 'paper' | 'sepia' | 'ink';

export interface ThemePalette {
  bg: string;
  bgElevated: string;
  surface: string;
  surfaceHover: string;
  surfaceMuted: string;
  border: string;
  borderStrong: string;
  text: string;
  textSecondary: string;
  textMuted: string;
  accent: string;
  accentSoft: string;
  teal: string;
  tealSoft: string;
  danger: string;
  warning: string;
  highlightAmber: string;
  highlightTeal: string;
  highlightRose: string;
  highlightSky: string;
}

export const THEMES: Record<ThemeMode, ThemePalette> = {
  paper: {
    bg: '#F6F1E9',
    bgElevated: '#FCF9F3',
    surface: '#FFFDF9',
    surfaceHover: '#F3ECE0',
    surfaceMuted: '#EFE7DA',
    border: 'rgba(68, 53, 35, 0.11)',
    borderStrong: 'rgba(68, 53, 35, 0.22)',
    text: '#1E1811',
    textSecondary: '#473D31',
    textMuted: '#7A6E5D',
    accent: '#B45309',
    accentSoft: 'rgba(180, 83, 9, 0.11)',
    teal: '#0F766E',
    tealSoft: 'rgba(15, 118, 110, 0.11)',
    danger: '#B91C1C',
    warning: '#D97706',
    highlightAmber: 'rgba(251, 191, 36, 0.28)',
    highlightTeal: 'rgba(20, 184, 166, 0.22)',
    highlightRose: 'rgba(244, 63, 94, 0.20)',
    highlightSky: 'rgba(56, 189, 248, 0.22)',
  },
  sepia: {
    bg: '#EDE4D3',
    bgElevated: '#F4ECDD',
    surface: '#F7F0E2',
    surfaceHover: '#E7DCC8',
    surfaceMuted: '#E2D6C0',
    border: 'rgba(72, 54, 30, 0.14)',
    borderStrong: 'rgba(72, 54, 30, 0.26)',
    text: '#292014',
    textSecondary: '#4F412F',
    textMuted: '#7E6E57',
    accent: '#9A3412',
    accentSoft: 'rgba(154, 52, 18, 0.12)',
    teal: '#115E59',
    tealSoft: 'rgba(17, 94, 89, 0.12)',
    danger: '#991B1B',
    warning: '#B45309',
    highlightAmber: 'rgba(245, 158, 11, 0.28)',
    highlightTeal: 'rgba(15, 118, 110, 0.22)',
    highlightRose: 'rgba(225, 29, 72, 0.18)',
    highlightSky: 'rgba(14, 165, 233, 0.20)',
  },
  ink: {
    bg: '#141210',
    bgElevated: '#1A1714',
    surface: '#201C18',
    surfaceHover: '#2A251F',
    surfaceMuted: '#26211C',
    border: 'rgba(245, 234, 218, 0.10)',
    borderStrong: 'rgba(245, 234, 218, 0.20)',
    text: '#F2EAE0',
    textSecondary: '#CFC3B4',
    textMuted: '#948776',
    accent: '#F59E0B',
    accentSoft: 'rgba(245, 158, 11, 0.16)',
    teal: '#2DD4BF',
    tealSoft: 'rgba(45, 212, 191, 0.14)',
    danger: '#F87171',
    warning: '#FBBF24',
    highlightAmber: 'rgba(245, 158, 11, 0.26)',
    highlightTeal: 'rgba(45, 212, 191, 0.22)',
    highlightRose: 'rgba(251, 113, 133, 0.22)',
    highlightSky: 'rgba(56, 189, 248, 0.22)',
  },
};

export const TYPOGRAPHY = {
  sans: '"PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
  serif: '"Songti SC", "Noto Serif SC", "Source Serif 4", Georgia, "Times New Roman", serif',
  mono: '"JetBrains Mono", "Cascadia Code", Consolas, ui-monospace, monospace',
};
