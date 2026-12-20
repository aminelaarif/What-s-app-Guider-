// Team (M12): who works in this business, and with which role.
//   Owner  everything
//   Admin  settings, WhatsApp numbers, automations; adds and manages agents
//   Agent  conversations only: reply, take over, hand back, take chats
// Everyone sees the list (to know who to hand a chat to); owners and admins
// add people, change roles and remove them.
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { UserPlus } from 'lucide-react';
import { PageHeader } from '../../components/ui/PageHeader.jsx';
import { Card, CardHeader } from '../../components/ui/Card.jsx';
import { Button } from '../../components/ui/Button.jsx';
import { Badge } from '../../components/ui/Badge.jsx';
import { Alert } from '../../components/ui/Alert.jsx';
import { Spinner } from '../../components/ui/Spinner.jsx';
import { Modal } from '../../components/ui/Modal.jsx';
import { FormField } from '../../components/ui/FormField.jsx';
import { Input, Select } from '../../components/ui/Input.jsx';
import { ConfirmDialog } from '../../components/ui/ConfirmDialog.jsx';
import { useCurrentBusiness } from '../../features/businesses/useBusinesses.js';
import { useAddMember, useMembers, useUpdateMember } from '../../features/team/useTeam.js';
import { errorMessage } from '../../lib/errors.js';
import { formatRelative } from '../../lib/relativeTime.js';

const ROLE_TONE = { owner: 'success', admin: 'info', agent: 'neutral' };

export function TeamPage() {
  const { t, i18n } = useTranslation();
  const { businessId, role } = useCurrentBusiness();
  const members = useMembers(businessId);
  const update = useUpdateMember(businessId);
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState(null);
  const canManage = role === 'owner' || role === 'admin';
  // Admins manage agents; the owner manages admins and agents.
  const manageable = (m) => canManage && !m.isYou && m.role !== 'owner' && (role === 'owner' || m.role === 'agent');

  return (
    <>
      <PageHeader
        title={t('team.title')}
        description={t('team.description')}
        actions={canManage && <Button onClick={() => setAdding(true)}><UserPlus className="size-4" aria-hidden />{t('team.add')}</Button>}
      />
      <Card>
        <CardHeader title={t('team.rolesTitle')} description={t('team.rolesDescription')} />
        {members.isPending && <div className="flex justify-center p-8"><Spinner /></div>}
        {members.error && <div className="p-5"><Alert tone="error">{errorMessage(t, members.error)}</Alert></div>}
        {update.error && <div className="px-5 pt-4"><Alert tone="error">{errorMessage(t, update.error)}</Alert></div>}
        <ul className="divide-y divide-slate-100">
          {members.data?.map((m) => (
            <li key={m.id} className={`flex flex-wrap items-center gap-3 px-5 py-3 ${m.isActive ? '' : 'bg-slate-50 text-slate-400'}`}>
              <div className="min-w-0 flex-1">
                <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-slate-900">
                  <span className={m.isActive ? '' : 'text-slate-500'}>{m.name || m.email}</span>
                  {m.isYou && <span className="text-xs font-normal text-slate-400">{t('team.you')}</span>}
                  {!m.isActive && <Badge>{t('team.removed')}</Badge>}
                </p>
                <p className="truncate text-xs text-slate-500">
                  <span dir="ltr">{m.email}</span>
                  {' · '}
                  {m.lastLoginAt ? t('team.lastLogin', { when: formatRelative(m.lastLoginAt, i18n.language) }) : t('team.neverLoggedIn')}
                  {m.isActive && m.openConversations > 0 && <>{' · '}{t('team.openChats', { count: m.openConversations })}</>}
                </p>
              </div>
              {manageable(m) && m.isActive ? (
                <Select
                  value={m.role}
                  onChange={(e) => update.mutate({ memberId: m.id, role: e.target.value })}
                  className="w-32!"
                  aria-label={t('team.roleFor', { name: m.name })}
                  disabled={role !== 'owner'}
                >
                  {['admin', 'agent'].map((r) => <option key={r} value={r}>{t(`roles.${r}`)}</option>)}
                </Select>
              ) : (
                <Badge tone={ROLE_TONE[m.role]}>{t(`roles.${m.role}`)}</Badge>
              )}
              {manageable(m) && (m.isActive ? (
                <Button size="sm" variant="ghost" onClick={() => setRemoving(m)}>{t('team.remove')}</Button>
              ) : (
                <Button size="sm" variant="secondary" loading={update.isPending} onClick={() => update.mutate({ memberId: m.id, isActive: true })}>{t('team.restore')}</Button>
              ))}
            </li>
          ))}
        </ul>
      </Card>

      <AddMemberDialog businessId={businessId} open={adding} onClose={() => setAdding(false)} ownerView={role === 'owner'} />
      <ConfirmDialog
        open={Boolean(removing)}
        onClose={() => setRemoving(null)}
        onConfirm={() => update.mutate({ memberId: removing.id, isActive: false }, { onSuccess: () => setRemoving(null) })}
        loading={update.isPending}
        title={t('team.removeTitle', { name: removing?.name ?? '' })}
        description={t('team.removeDescription', { count: removing?.openConversations ?? 0 })}
        confirmLabel={t('team.remove')}
      />
    </>
  );
}

function AddMemberDialog({ businessId, open, onClose, ownerView }) {
  const { t } = useTranslation();
  const add = useAddMember(businessId);
  const empty = { email: '', fullName: '', role: 'agent', password: '' };
  const [form, setForm] = useState(empty);
  const [done, setDone] = useState(null);
  const fields = add.error?.fieldErrors?.() ?? {};
  const set = (patch) => setForm((f) => ({ ...f, ...patch }));
  const close = () => { setForm(empty); setDone(null); add.reset(); onClose(); };

  const submit = (e) => {
    e.preventDefault();
    const body = { email: form.email.trim(), role: form.role };
    if (form.fullName.trim()) body.fullName = form.fullName.trim();
    if (form.password) body.password = form.password;
    add.mutate(body, { onSuccess: (data) => setDone(data) });
  };

  return (
    <Modal open={open} onClose={close} title={t('team.addTitle')}>
      {done ? (
        <div className="space-y-4">
          <Alert tone="success">
            {done.newAccount ? t('team.addedNew', { email: done.member.email }) : t('team.addedExisting', { name: done.member.name })}
          </Alert>
          <div className="flex justify-end"><Button onClick={close}>{t('team.done')}</Button></div>
        </div>
      ) : (
        <form onSubmit={submit} className="space-y-4" noValidate>
          <p className="text-sm text-slate-600">{t('team.addHint')}</p>
          <FormField label={t('team.email')} error={fields.email}>
            <Input type="email" autoComplete="off" required value={form.email} onChange={(e) => set({ email: e.target.value })} dir="ltr" />
          </FormField>
          <FormField label={t('team.name')} optional={t('team.ifNew')} error={fields.fullName}>
            <Input value={form.fullName} maxLength={120} onChange={(e) => set({ fullName: e.target.value })} />
          </FormField>
          <FormField label={t('team.password')} optional={t('team.ifNew')} hint={t('team.passwordHint')} error={fields.password}>
            <Input type="password" autoComplete="new-password" value={form.password} onChange={(e) => set({ password: e.target.value })} />
          </FormField>
          <FormField label={t('team.role')} hint={t(`team.roleHint.${form.role}`)}>
            <Select value={form.role} onChange={(e) => set({ role: e.target.value })}>
              <option value="agent">{t('roles.agent')}</option>
              {ownerView && <option value="admin">{t('roles.admin')}</option>}
            </Select>
          </FormField>
          {add.error && !Object.keys(fields).length && <Alert tone="error">{errorMessage(t, add.error)}</Alert>}
          <div className="flex justify-end gap-2 border-t border-slate-200 pt-4">
            <Button variant="secondary" onClick={close}>{t('common.cancel')}</Button>
            <Button type="submit" loading={add.isPending}>{t('team.addButton')}</Button>
          </div>
        </form>
      )}
    </Modal>
  );
}
