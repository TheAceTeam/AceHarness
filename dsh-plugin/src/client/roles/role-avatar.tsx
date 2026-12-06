import { optionalCopy, useCopy } from '../locale.js';
import { Button } from '@deepseek-ai/dsh-client-ui-primitives';
import { Bot } from 'lucide-react';
import { useState } from 'react';
import { createPortal } from 'react-dom';
import SharedAvatarPicker from '@/components/AvatarPicker.js';
import SpriteAvatar from '@/components/SpriteAvatar.js';
import { getSpriteAvatarName, resolveSpriteAvatarEntry, type AvatarSpriteEntry } from '@/lib/avatar/sprite.js';
import { Popover, PopoverContent, PopoverTrigger } from '../ui/shadcn.js';
import { isRoleAvatarId, type RoleAvatarId } from '../../shared/types.js';

const spriteBackgroundImage = 'var(--af-avatar-atlas)';

export function RoleAvatar({ id }: { id?: RoleAvatarId }) {
  return <span className="af-avatar af-avatar-scope" aria-hidden="true">
    <SpriteAvatar avatar={isRoleAvatarId(id) ? id : undefined} spriteBackgroundImage={spriteBackgroundImage}
      imageClassName="!bg-transparent" fallback={<Bot size={18} />} size="100%" />
  </span>;
}

export function AvatarPicker({ value, select, compact = false }: { value?: RoleAvatarId; select(id?: RoleAvatarId): void; compact?: boolean }) {
  const { t: translate, locale } = useCopy();
  const [open, setOpen] = useState(false);
  const entry = resolveSpriteAvatarEntry(value);
  const avatarName = (item: AvatarSpriteEntry) => /^zh(?:-|$)/i.test(locale)
    ? getSpriteAvatarName(item) : translate('avatar.entry', { number: item.index + 1 });
  const name = entry ? avatarName(entry) : translate('avatar.default');

  function choose(id?: RoleAvatarId) {
    select(id);
    setOpen(false);
  }

  return <fieldset className={`af-avatar-field${compact ? ' af-avatar-field-compact' : ''}`}>
    {!compact && <legend>{translate('avatar.title')}</legend>}
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button type="button" variant={compact ? 'toolbar' : 'outline'} className={compact ? 'af-avatar-trigger-compact' : undefined} aria-label={translate('avatar.selectNamed', { p0: name })} title={translate('avatar.changeNamed', { p0: name })}>
          <RoleAvatar id={value} />
          {!compact && (entry ? name : translate('avatar.select'))}
        </Button>
      </PopoverTrigger>
      {createPortal(<PopoverContent aria-label={translate('avatar.select')} className="af-avatar-popover af-avatar-scope">
        <SharedAvatarPicker
          value={value}
          className="af-avatar-picker"
          spriteBackgroundImage={spriteBackgroundImage}
          tooltipClassName="af-avatar-tooltip"
          categoryLabel={(id, label) => optionalCopy(`avatar.category.${id}`) ?? label}
          avatarName={avatarName}
          onChange={(id) => { if (isRoleAvatarId(id)) choose(id); }}
        />
        {value && <footer className="af-avatar-footer">
          <Button type="button" variant="ghost" size="sm" onClick={() => choose()}>{translate('avatar.reset')}</Button>
        </footer>}
      </PopoverContent>, document.body)}
    </Popover>
  </fieldset>;
}
