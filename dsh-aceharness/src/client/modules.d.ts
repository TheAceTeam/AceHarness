declare module '*.css' {
  const css: string;
  export default css;
}

declare module '*.png' {
  const src: string;
  export default src;
}

declare module '*.ico' {
  const src: string;
  export default src;
}

declare module '*.svg' {
  const src: string;
  export default src;
}

declare module '@deepseek-ai/dsh-client-ui-primitives' {
  import type { ButtonHTMLAttributes, ForwardRefExoticComponent, ReactNode, RefAttributes } from 'react';

  export const Button: ForwardRefExoticComponent<
    ButtonHTMLAttributes<HTMLButtonElement> & {
      variant?: 'primary' | 'ghost' | 'outline' | 'toolbar';
      size?: 'md' | 'sm';
      icon?: ReactNode;
    } & RefAttributes<HTMLButtonElement>
  >;
  type PickerIconProps = { className?: string; size?: number };
  export function Modal(props: {
    open: boolean; title: string; closeLabel?: string; onClose(): void; children: ReactNode;
    description?: string; footer?: ReactNode;
    className?: string; contentClassName?: string;
  }): ReactNode;
  export function InlineEditor(props: {
    value: string; label: string; onChange(value: string): void; onSave(): void; onCancel(): void;
  }): ReactNode;
  export function SegmentedTabs<Value extends string>(props: {
    items: readonly [{ value: Value; label: ReactNode; id: string; panelId: string }, ...{ value: Value; label: ReactNode; id: string; panelId: string }[]];
    value: Value; onChange(value: Value): void; label: string; size?: 'sm' | 'md';
  }): ReactNode;
  export function CodeBlock(props: {
    code: string; lang?: string; lineNumbers?: boolean; showHeader?: boolean; copyLabel: string; copiedLabel: string;
  }): ReactNode;
  export function Tooltip(props: {
    label: string; children: ReactNode; side?: 'top' | 'right' | 'bottom' | 'left'; portal?: boolean; delayMs?: number;
  }): ReactNode;
  export function IconChevronDownOutlineRegular(props: PickerIconProps): ReactNode;
  export function IconDataOutlineRegular(props: PickerIconProps): ReactNode;
  export function IconUsersOutlineRegular(props: PickerIconProps): ReactNode;
  export function IconWarningOutlineRegular(props: PickerIconProps): ReactNode;
  export function StateDot(props: { state: 'ongoing' }): ReactNode;
  export function Tag(props: { children?: ReactNode; className?: string; tone: 'neutral' | 'info' | 'success' | 'warning' }): ReactNode;
  export function Toast(props: { text: string; icon: ReactNode; anchor: HTMLElement | null; onDone(): void }): ReactNode;
}
