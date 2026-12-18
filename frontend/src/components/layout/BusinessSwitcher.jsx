import { useState } from 'react';
import { useNavigate } from 'react-router';
import { useTranslation } from 'react-i18next';
import { Building2, Check, ChevronsUpDown, Plus } from 'lucide-react';
import { Menu, MenuItem, MenuLabel, MenuSeparator } from '../ui/Menu.jsx';
import { Modal } from '../ui/Modal.jsx';
import { FormField } from '../ui/FormField.jsx';
import { Input, Select } from '../ui/Input.jsx';
import { Button } from '../ui/Button.jsx';
import { Alert } from '../ui/Alert.jsx';
import { useMe } from '../../features/auth/useAuth.js';
import { useCreateBusiness } from '../../features/businesses/useBusinesses.js';
import { LANGUAGES } from '../../i18n/index.js';
import { errorMessage } from '../../lib/errors.js';

export function BusinessSwitcher({ currentBusiness }) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const { data: me } = useMe();
  const [creating, setCreating] = useState(false);
  const memberships = me?.memberships ?? [];

  return (
    <>
      <Menu
        align="start"
        trigger={({ toggle, open }) => (
          <button
            type="button"
            onClick={toggle}
            aria-expanded={open}
            aria-label={t('topbar.switchBusiness')}
            className="flex max-w-64 items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-slate-100"
          >
            <Building2 className="size-4 shrink-0 text-slate-500" aria-hidden />
            <span className="truncate font-medium text-slate-900">{currentBusiness?.name ?? '…'}</span>
            <ChevronsUpDown className="size-3.5 shrink-0 text-slate-400" aria-hidden />
          </button>
        )}
      >
        <MenuLabel>{t('topbar.yourBusinesses')}</MenuLabel>
        {memberships.map((m) => (
          <MenuItem
            key={m.business.id}
            active={m.business.id === currentBusiness?.id}
            onClick={() => navigate(`/b/${m.business.id}/overview`)}
          >
            <span className="flex items-center justify-between gap-3">
              <span className="truncate">{m.business.name}</span>
              <span className="flex items-center gap-1.5 text-xs text-slate-400">
                {t(`roles.${m.role}`)}
                {m.business.id === currentBusiness?.id && <Check className="size-3.5 text-emerald-600" aria-hidden />}
              </span>
            </span>
          </MenuItem>
        ))}
        <MenuSeparator />
        <MenuItem icon={Plus} onClick={() => setCreating(true)}>{t('topbar.createBusiness')}</MenuItem>
      </Menu>

      <CreateBusinessModal
        open={creating}
        onClose={() => setCreating(false)}
        defaultLanguage={LANGUAGES.includes(i18n.language) ? i18n.language : 'en'}
        onCreated={(id) => {
          setCreating(false);
          navigate(`/b/${id}/overview`);
        }}
      />
    </>
  );
}

function CreateBusinessModal({ open, onClose, onCreated, defaultLanguage }) {
  const { t } = useTranslation();
  const create = useCreateBusiness();
  const [name, setName] = useState('');
  const [language, setLanguage] = useState(defaultLanguage);

  const submit = (e) => {
    e.preventDefault();
    create.mutate(
      { name, defaultLanguage: language },
      {
        onSuccess: (data) => {
          setName('');
          create.reset();
          onCreated(data.business.id);
        },
      },
    );
  };
  const fieldErrors = create.error?.fieldErrors?.() ?? {};

  return (
    <Modal open={open} onClose={onClose} title={t('topbar.newBusinessTitle')}>
      <form onSubmit={submit} className="space-y-4">
        {create.error && !fieldErrors.name && <Alert tone="error">{errorMessage(t, create.error)}</Alert>}
        <FormField label={t('topbar.newBusinessName')} error={fieldErrors.name}>
          <Input value={name} onChange={(e) => setName(e.target.value)} required minLength={2} maxLength={120} autoFocus />
        </FormField>
        <FormField label={t('auth.businessLanguage')}>
          <Select value={language} onChange={(e) => setLanguage(e.target.value)}>
            {LANGUAGES.map((l) => <option key={l} value={l}>{t(`languages.${l}`)}</option>)}
          </Select>
        </FormField>
        <div className="flex justify-end gap-2 pt-2">
          <Button variant="secondary" onClick={onClose}>{t('common.cancel')}</Button>
          <Button type="submit" loading={create.isPending}>{create.isPending ? t('common.creating') : t('common.create')}</Button>
        </div>
      </form>
    </Modal>
  );
}
