import type { ColorName } from './types';

export const COLOR_NAMES: { id: ColorName; label: string }[] = [
  { id: 'blue', label: 'Azul' },
  { id: 'pink', label: 'Rosa' },
  { id: 'yellow', label: 'Amarillo' },
  { id: 'green', label: 'Verde' },
  { id: 'purple', label: 'Violeta' },
  { id: 'orange', label: 'Naranja' },
  { id: 'teal', label: 'Turquesa' },
  { id: 'red', label: 'Rojo' },
  { id: 'gray', label: 'Gris' },
];

/** Clase CSS que define las variables --m-soft, --m-strong y --m-ink del color. */
export const colorClass = (c: ColorName | undefined | null) => `m-${c ?? 'gray'}`;
