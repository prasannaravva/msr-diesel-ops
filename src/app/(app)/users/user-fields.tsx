"use client";

import { startTransition, useActionState, useState } from "react";
import type { FormState } from "@/app/form-state";
import { hasSiteAssignment, SITE_REQUIRED } from "@/features/identity/domain/site-assignment";

export interface UserChoices {
  roles: { id: number; name: string }[];
  sites: { id: number; name: string }[];
  canGiveAllSites: boolean;
}
export interface UserAssignment {
  name: string;
  roleId: number;
  allSites: boolean;
  sites: { siteId: number }[];
}
interface Props extends UserChoices {
  user?: UserAssignment;
  action: (state: FormState, form: FormData) => Promise<FormState>;
  submit: string;
  restore?: boolean;
  onCompleted?: (result: FormState) => void;
}

/** Controlled inputs preserve the user's entries when HTML or server-side validation fails. */
export function UserForm({ roles, sites, user, canGiveAllSites, action, submit, restore, onCompleted }: Props) {
  const [mobile, setMobile] = useState("");
  const [name, setName] = useState(user?.name ?? "");
  const [roleId, setRoleId] = useState(String(user?.roleId ?? ""));
  const [allSites, setAllSites] = useState(Boolean(user?.allSites && canGiveAllSites));
  const [siteIds, setSiteIds] = useState(user?.sites.map(site => site.siteId) ?? []);
  const [siteError, setSiteError] = useState(false);
  const [state, run, pending] = useActionState(async (previous: FormState, form: FormData) => {
    const result = await action(previous, form);
    if (result.message && !result.error) {
      if (!user) {
        setMobile(""); setName(""); setRoleId(""); setAllSites(false); setSiteIds([]);
      }
      onCompleted?.(result);
    }
    return result;
  }, {});
  return (
    // Not `action={run}`: React resets such a form when the action ends. The role and sites would then show, and next
    // time send, their first values while the state above still held the chosen ones.
    <form className="form" aria-busy={pending} onSubmit={event => {
      event.preventDefault();
      if (!hasSiteAssignment(allSites, siteIds)) {
        setSiteError(true);
        event.currentTarget.querySelector<HTMLInputElement>('input[name="allSites"], input[name="siteIds"]')?.focus();
        return;
      }
      if (restore && !window.confirm(`Restore ${user?.name}'s account? Continue only if this is the same person. They will receive a new temporary password and their existing history will be retained.`)) return;
      const form = new FormData(event.currentTarget);
      startTransition(() => run(form));
    }}>
      {!user && <label>Mobile number<input name="mobile" type="tel" inputMode="numeric" value={mobile} onChange={e => setMobile(e.target.value)} required autoComplete="off" /></label>}
      <label>Name<input name="name" value={name} onChange={e => setName(e.target.value)} readOnly={restore} required autoComplete="off" /></label>
      <label>Role<select name="roleId" value={roleId} onChange={e => setRoleId(e.target.value)} required>
        <option value="" disabled>Choose a role</option>
        {roles.map(role => <option key={role.id} value={role.id}>{role.name}</option>)}
      </select></label>
      <fieldset aria-invalid={siteError || undefined}>
        <legend>Sites (required)</legend>
        <p className="hint">Choose at least one site, or select All sites if authorized.</p>
        {canGiveAllSites && <label className="check"><input type="checkbox" name="allSites" checked={allSites} onChange={e => { setAllSites(e.target.checked); setSiteError(false); }} />All sites</label>}
        <div className="user-site-options">
          {sites.map(site => <label key={site.id} className="check">
            <input type="checkbox" name="siteIds" value={site.id} checked={!allSites && siteIds.includes(site.id)} disabled={allSites} onChange={e => {
              setSiteIds(previous => e.target.checked ? [...previous, site.id] : previous.filter(id => id !== site.id));
              setSiteError(false);
            }} />{site.name}
          </label>)}
        </div>
        {siteError && <p role="alert" className="form__error">{SITE_REQUIRED}</p>}
      </fieldset>
      <button className="button" type="submit" disabled={pending}>{pending ? "Working…" : submit}</button>
      {state.error && <p className="form__error" role="alert">{state.error}</p>}
      {state.message && !siteError && !onCompleted && <p className="form__done" role="status">{state.message}{state.secret && <strong className="form__secret">{state.secret}</strong>}</p>}
    </form>
  );
}
