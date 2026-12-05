import { Button } from '@deepseek-ai/dsh-client-ui-primitives';
import { Bot } from 'lucide-react';
import { useState } from 'react';
import { createPortal } from 'react-dom';
import SharedAvatarPicker from '../src/components/AvatarPicker.js';
import SpriteAvatar from '../src/components/SpriteAvatar.js';
import { getSpriteAvatarName, resolveSpriteAvatarEntry } from '../src/lib/avatar/sprite.js';
import { Popover, PopoverContent, PopoverTrigger } from './shadcn.js';
import { isRoleAvatarId, type RoleAvatarId } from './types.js';

const spriteBackgroundImage = 'var(--af-avatar-atlas)';

export function RoleAvatar({ id }: { id?: RoleAvatarId }) {
  return <span className="af-avatar af-avatar-scope" aria-hidden="true">
    <SpriteAvatar avatar={isRoleAvatarId(id) ? id : undefined} spriteBackgroundImage={spriteBackgroundImage}
      imageClassName="!bg-transparent" fallback={<Bot size={18} />} size="100%" />
  </span>;
}

export function AvatarPicker({ value, select, compact = false }: { value?: RoleAvatarId; select(id?: RoleAvatarId): void; compact?: boolean }) {
  const [open, setOpen] = useState(false);
  const entry = resolveSpriteAvatarEntry(value);
  const name = entry ? getSpriteAvatarName(entry) : '默认头像';

  function choose(id?: RoleAvatarId) {
    select(id);
    setOpen(false);
  }

  return <fieldset className={`af-avatar-field${compact ? ' af-avatar-field-compact' : ''}`}>
    {!compact && <legend>头像</legend>}
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button type="button" variant={compact ? 'toolbar' : 'outline'} className={compact ? 'af-avatar-trigger-compact' : undefined} aria-label={`选择${name}头像`} title={`更改头像（${name}）`}>
          <RoleAvatar id={value} />
          {!compact && (entry ? name : '选择头像')}
        </Button>
      </PopoverTrigger>
      {createPortal(<PopoverContent aria-label="选择头像" className="af-avatar-popover af-avatar-scope">
        <SharedAvatarPicker
          value={value}
          className="af-avatar-picker"
          spriteBackgroundImage={spriteBackgroundImage}
          tooltipClassName="af-avatar-tooltip"
          onChange={(id) => { if (isRoleAvatarId(id)) choose(id); }}
        />
        {value && <footer className="af-avatar-footer">
          <Button type="button" variant="ghost" size="sm" onClick={() => choose()}>恢复默认头像</Button>
        </footer>}
      </PopoverContent>, document.body)}
    </Popover>
  </fieldset>;
}
