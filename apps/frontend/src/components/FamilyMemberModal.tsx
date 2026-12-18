import { useEffect, useState } from "react";
import { api } from "../lib/api";
import { Modal, useAction } from "../pages/investments/kit";
import { Contact, ContactList, FamilyMember } from "../types";
import "../styles/family.css";

/** The relations most people pick, one tap each. Anything else can be typed. */
export const RELATIONS = ["Mother", "Father", "Spouse", "Son", "Daughter", "Brother", "Sister", "Grandparent"];

/**
 * Adds or changes a family member: a name, how they are related, and a
 * phone number if wanted. They can come from a contact, whose name and
 * number fill in - or be someone who is not a contact at all.
 */
export function FamilyMemberModal({
  member,
  onClose,
  onSaved,
  onDeleted,
}: {
  /** null adds someone new. */
  member: FamilyMember | null;
  onClose: () => void;
  onSaved: (member: FamilyMember) => void;
  onDeleted?: (id: string) => void;
}) {
  const [name, setName] = useState(member?.name ?? "");
  const [relation, setRelation] = useState(member?.relation ?? "");
  const [phone, setPhone] = useState(member?.phone ?? "");
  const [contactId, setContactId] = useState(member?.contactId ?? "");
  const [contacts, setContacts] = useState<Contact[] | null>(null);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const { busy, error, setError, run } = useAction();

  useEffect(() => {
    api
      .get<ContactList>("/contacts")
      .then((list) => setContacts([...list.contacts].sort((a, b) => a.name.localeCompare(b.name))))
      .catch(() => setContacts([]));
  }, []);

  const linked = contacts?.find((contact) => contact.id === contactId) ?? null;

  function pickContact(id: string) {
    setContactId(id);
    const contact = contacts?.find((candidate) => candidate.id === id);
    if (!contact) return;
    setName(contact.name);
    if (contact.phone) setPhone(contact.phone);
  }

  async function save() {
    if (!name.trim() && !contactId) return setError("Give them a name, or pick them from your contacts.");
    if (!relation.trim()) return setError("Say how they're related — Mother, Brother, or anything.");
    const body = {
      name: name.trim() || null,
      relation: relation.trim(),
      phone: phone.trim() || null,
      contactId: contactId || null,
    };
    const saved = await run(() =>
      member ? api.patch<FamilyMember>(`/family-members/${member.id}`, body) : api.post<FamilyMember>("/family-members", body)
    );
    if (saved) onSaved(saved);
  }

  async function remove() {
    if (!member) return;
    const done = await run(() => api.delete(`/family-members/${member.id}`));
    if (done !== null) onDeleted?.(member.id);
  }

  return (
    <Modal
      title={member ? `Edit ${member.name}` : "Add a family member"}
      icon="ic-users"
      onClose={onClose}
      error={error}
      sub="Mark payments as for them. Nobody owes anything — this is only where the money went."
      actions={
        <>
          {member && onDeleted && (
            <button
              className={`btn ${confirmingDelete ? "btn-danger" : "btn-danger-text"}`}
              disabled={busy}
              onClick={() => (confirmingDelete ? remove() : setConfirmingDelete(true))}
            >
              {confirmingDelete ? "Really remove?" : "Remove"}
            </button>
          )}
          <span className="spacer" />
          <button className="btn btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn-primary" disabled={busy} onClick={save}>
            {busy ? "Saving…" : member ? "Save" : "Add"}
          </button>
        </>
      }
    >
      <div className="form-grid">
        <label className="field field-wide">
          <span>Pick from contacts (optional)</span>
          <select value={contactId} onChange={(e) => pickContact(e.target.value)} disabled={contacts === null}>
            <option value="">{contacts === null ? "Loading contacts…" : "Not a contact"}</option>
            {(contacts ?? []).map((contact) => (
              <option key={contact.id} value={contact.id}>
                {contact.name}
                {contact.phone ? ` · ${contact.phone}` : ""}
              </option>
            ))}
          </select>
          {linked && <span className="field-hint">Name and number filled in from {linked.name}. You can still change them.</span>}
        </label>
        <label className="field field-wide">
          <span>Name</span>
          <input autoFocus={!member} value={name} onChange={(e) => setName(e.target.value)} placeholder="Amma" maxLength={80} />
        </label>
        <div className="field field-wide family-relation-field">
          <label className="field-label" htmlFor="family-relation">
            How are they related?
          </label>
          <div className="chip-row family-relations" role="group" aria-label="Quick picks">
            {RELATIONS.map((option) => {
              const on = relation.trim().toLowerCase() === option.toLowerCase();
              return (
                <button
                  key={option}
                  type="button"
                  className={`chip chip-sm${on ? " on" : ""}`}
                  aria-pressed={on}
                  onClick={() => setRelation(option)}
                >
                  {option}
                </button>
              );
            })}
          </div>
          <input
            id="family-relation"
            value={relation}
            onChange={(e) => setRelation(e.target.value)}
            placeholder="Or type one — Mama, Mother-in-law…"
            maxLength={40}
          />
        </div>
        <label className="field field-wide">
          <span>Phone (optional)</span>
          <input value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" placeholder="98765 43210" maxLength={30} />
        </label>
      </div>
      {member && onDeleted && confirmingDelete && (
        <p className="field-hint family-remove-note">
          Payments marked for {member.name} stay as they are, just no longer marked for anyone.
        </p>
      )}
    </Modal>
  );
}
