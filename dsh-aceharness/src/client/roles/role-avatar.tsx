import { optionalCopy, useCopy } from '../locale.js';
import { Button, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives';
import { Bot, Check, Pencil, RotateCcw } from 'lucide-react';
import { useState } from 'react';
import SpriteAvatar from '@/components/SpriteAvatar.js';
import {
  AVATAR_PICKER_CATEGORIES, buildSpriteAvatarValue, getAvatarCategoryForEntry, getSpriteAvatarName,
  resolveSpriteAvatarEntry, type AvatarCategory, type AvatarSpriteEntry,
} from '@/lib/avatar/sprite.js';
import { Popover, PopoverContent, PopoverTrigger } from '../ui/shadcn.js';
import { isRoleAvatarId, type RoleAvatarId } from '../../shared/types.js';

const spriteBackgroundImage = 'var(--af-avatar-atlas)';

export function RoleAvatar({ id }: { id?: RoleAvatarId }) {
  const hasSprite = isRoleAvatarId(id);
  return <span className="af-avatar af-avatar-scope" data-default={!hasSprite || undefined} aria-hidden="true">
    {hasSprite ? <SpriteAvatar avatar={id} spriteBackgroundImage={spriteBackgroundImage} imageClassName="bg-transparent" size="100%" />
      : <Bot size={18} />}
  </span>;
}

export function AvatarPicker({ value, select, disabled }: { value?: RoleAvatarId; select(id?: RoleAvatarId): void; disabled?: boolean }) {
  const { t: translate, locale } = useCopy();
  const [open, setOpen] = useState(false);
  const entry = resolveSpriteAvatarEntry(value);
  const [category, setCategory] = useState(() => getAvatarCategoryForEntry(entry) ?? AVATAR_PICKER_CATEGORIES[0]);
  const categoryLabel = (item: AvatarCategory) => optionalCopy(`avatar.category.${item.id}`) ?? item.label;
  const avatarName = (item: AvatarSpriteEntry) => /^zh(?:-|$)/i.test(locale)
    ? getSpriteAvatarName(item) : translate('avatar.entry', { number: item.index + 1 });
  const name = entry ? avatarName(entry) : translate('avatar.default');

  function choose(id?: RoleAvatarId) {
    if (id !== value) select(id);
    setOpen(false);
  }

  return <Popover open={open} onOpenChange={(nextOpen) => {
    if (nextOpen && disabled) return;
    if (nextOpen) setCategory(getAvatarCategoryForEntry(entry) ?? AVATAR_PICKER_CATEGORIES[0]);
    setOpen(nextOpen);
  }}>
    <PopoverTrigger asChild>
      <Button variant="ghost" className="af-avatar-trigger" aria-disabled={disabled}
        aria-label={translate('avatar.selectNamed', { p0: name })} title={translate('avatar.changeNamed', { p0: name })}>
        <RoleAvatar id={value} />
        <span className="af-avatar-edit"><Pencil size={11} aria-hidden="true" /></span>
      </Button>
    </PopoverTrigger>
    <PopoverContent aria-label={translate('avatar.select')} className="af-avatar-popover" sideOffset={8}>
      <header className="af-avatar-heading">
        <strong>{translate('avatar.select')}</strong>
        {value && <Button variant="ghost" size="sm" icon={<RotateCcw size={14} />} onClick={() => choose()}>
          {translate('avatar.reset')}
        </Button>}
      </header>
      <div className="af-avatar-categories" role="group" aria-label={translate('roles.category')}>
        {AVATAR_PICKER_CATEGORIES.map((item) => <Button key={item.id}
          variant={item.id === category.id ? 'toolbar' : 'ghost'} size="sm"
          aria-pressed={item.id === category.id} onClick={() => setCategory(item)}>{categoryLabel(item)}</Button>)}
      </div>
      <div key={category.id} className="af-avatar-grid" role="group" aria-label={categoryLabel(category)}>
        {category.entries.map((item) => {
          const id = buildSpriteAvatarValue(item.sheetId, item.index);
          if (!isRoleAvatarId(id)) return null;
          const selected = id === value;
          const label = avatarName(item);
          return <Tooltip key={id} label={label} side="top" portal delayMs={160}>
            <Button variant="ghost" className="af-avatar-option" aria-label={label} aria-pressed={selected}
              onClick={() => choose(id)}>
              <RoleAvatar id={id} />
              {selected && <span className="af-avatar-selected"><Check size={10} aria-hidden="true" /></span>}
            </Button>
          </Tooltip>;
        })}
      </div>
    </PopoverContent>
  </Popover>;
}
