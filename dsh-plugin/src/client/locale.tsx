import { useSyncExternalStore, type ComponentType } from 'react';
import zh from './locales/zh.json';
import en from './locales/en.json';
import { findRoleCategory } from '../shared/role-categories.js';

const namespace = 'aceflow';
export type CopyKey = keyof typeof en;
type Params = Record<string, unknown>;
const commonKeys: Partial<Record<CopyKey, string>> = {
  'common.cancel': 'cancel', 'common.close': 'close', 'common.copy': 'copy',
  'common.delete': 'delete', 'common.edit': 'edit', 'common.loading': 'loading',
  'common.retry': 'retry', 'common.save': 'save',
};

export interface AceFlowLocale {
  getSnapshot(): { active: string; revision: number };
  subscribe(listener: () => void): () => void;
  register(namespace: string, locale: string, dictionary: Record<string, string>): () => void;
  bind(namespace: string): (key: string, params?: Params) => string;
}

let runtime: AceFlowLocale | undefined;

export function registerCopy(locale: AceFlowLocale) {
  const disposeEn = locale.register(namespace, 'en', en);
  const disposeZh = locale.register(namespace, 'zh', zh satisfies Record<CopyKey, string>);
  runtime = locale;
  return () => {
    if (runtime === locale) runtime = undefined;
    disposeZh();
    disposeEn();
  };
}

export function translate(key: CopyKey, params?: Params): string {
  if (runtime) {
    const commonKey = commonKeys[key];
    return commonKey ? runtime.bind('common')(commonKey, params) : runtime.bind(namespace)(key, params);
  }
  return en[key].replace(/\{(\w+)\}/g, (placeholder, name: string) =>
    params && name in params ? String(params[name]) : placeholder);
}

export function optionalCopy(key: string) {
  return Object.hasOwn(en, key) ? translate(key as CopyKey) : undefined;
}

export function effortName(id: string, name?: string) {
  return optionalCopy(`effort.${id}`) ?? name ?? id;
}

export function roleCategoryName(categoryId?: string, label?: string) {
  const category = findRoleCategory(categoryId) ?? findRoleCategory(label);
  return category ? translate(`category.${category.id}`) : label ?? translate('roles.uncategorized');
}

const subscribe = (listener: () => void) => runtime?.subscribe(listener) ?? (() => {});
const read = () => runtime?.getSnapshot().revision ?? 0;

export function useCopy() {
  const revision = useSyncExternalStore(subscribe, read, read);
  return { t: translate, locale: runtime?.getSnapshot().active ?? 'en', revision };
}

export function localized<Props extends object>(Component: ComponentType<Props>) {
  return function Localized(props: Props) {
    useCopy();
    return <Component {...props} />;
  };
}
