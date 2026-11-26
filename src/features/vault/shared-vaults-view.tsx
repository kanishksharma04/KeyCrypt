"use client";

import { useCallback, useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Plus, ShieldAlert, Users } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { EmptyState } from "@/components/shared/empty-state";
import { generateItemId } from "@/lib/crypto";
import { useVaultUserId } from "@/providers/vault-user-provider";
import {
  deleteSharedVaultAction,
  deleteSharedVaultItemAction,
  getSharedVaultAction,
  removeSharedVaultMemberAction,
  setSharedVaultRoleAction,
  createSharedVaultItemAction,
  updateSharedVaultItemAction,
  type SharedVaultMemberRow,
  type SharedVaultSummary,
} from "@/server/shared-vault-actions";
import { lookupShareRecipientAction, type ShareRecipient } from "@/server/sharing-actions";
import type { DecryptedVaultItem, VaultItemType } from "@/types/vault";
import { KeyFingerprint } from "./key-fingerprint";
import { SharingSettings } from "./sharing-settings";
import { toDecryptedItem } from "./use-decrypted-items";
import { ViewItemDialog } from "./view-item-dialog";
import {
  addSharedVaultMember,
  createSharedVault,
  openSharedVaultItem,
  openSharedVaultKey,
  openSharedVaultName,
  sealSharedVaultItem,
} from "./shared-vaults";

const ROLE_LABEL = { OWNER: "Owner", EDITOR: "Editor", VIEWER: "Viewer" } as const;
const errorText = (err: unknown) => (err instanceof Error ? err.message : "Something went wrong.");

/** Families: the user's shared vaults, and creating one. */
export function SharedVaults({
  vaults,
  sharingReady,
}: {
  vaults: SharedVaultSummary[];
  sharingReady: boolean;
}) {
  const router = useRouter();
  const userId = useVaultUserId();
  const [name, setName] = useState("");
  const [isPending, startTransition] = useTransition();

  if (!sharingReady) {
    return (
      <div className="bg-card max-w-xl space-y-3 rounded-xl border p-4 shadow-xs">
        <p className="text-sm">
          Shared vaults use your sharing keys. Turn sharing on to create one or to be added to one.
        </p>
        <SharingSettings publicKey={null} />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <form
        className="flex max-w-xl gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (!name.trim()) return;
          startTransition(async () => {
            try {
              await createSharedVault(name.trim(), userId);
              setName("");
              toast.success("Shared vault created");
              router.refresh();
            } catch (err) {
              toast.error(errorText(err));
            }
          });
        }}
      >
        <label htmlFor="shared-vault-name" className="sr-only">
          New shared vault name
        </label>
        <Input
          id="shared-vault-name"
          placeholder="New shared vault, e.g. Family"
          maxLength={100}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <Button type="submit" disabled={isPending || !name.trim()}>
          {isPending ? (
            <Loader2 className="size-4 animate-spin" aria-hidden="true" />
          ) : (
            <Plus className="size-4" aria-hidden="true" />
          )}
          Create
        </Button>
      </form>

      {vaults.length === 0 ? (
        <EmptyState
          icon={Users}
          heading="No shared vaults yet"
          description="Create one, or ask someone to add you to theirs."
        />
      ) : (
        <ul className="space-y-4" aria-label="Shared vaults">
          {vaults.map((v) => (
            <li key={v.id}>
              <SharedVaultCard vault={v} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

interface OpenedItem {
  item: DecryptedVaultItem | null;
  id: string;
  type: VaultItemType;
}

function SharedVaultCard({ vault }: { vault: SharedVaultSummary }) {
  const router = useRouter();
  const userId = useVaultUserId();
  const [state, setState] = useState<
    | { status: "loading" }
    | { status: "error"; message: string }
    | {
        status: "open";
        key: CryptoKey;
        name: string;
        items: OpenedItem[];
        members: SharedVaultMemberRow[];
      }
  >({ status: "loading" });
  const [view, setView] = useState<DecryptedVaultItem | null>(null);
  const [editing, setEditing] = useState<DecryptedVaultItem | "new" | null>(null);
  const [isPending, startTransition] = useTransition();
  const canEdit = vault.role !== "VIEWER";
  const isOwner = vault.role === "OWNER";

  const load = useCallback(async () => {
    try {
      const { key } = await openSharedVaultKey(vault, userId);
      const [name, data] = await Promise.all([
        openSharedVaultName(key, vault),
        getSharedVaultAction({ vaultId: vault.id }),
      ]);
      if ("error" in data) throw new Error(data.error);
      const items = await Promise.all(
        data.items.map(async (row): Promise<OpenedItem> => {
          try {
            const { name: itemName, secret } = await openSharedVaultItem(key, vault.id, row);
            const item = toDecryptedItem(
              { ...row, name: null, favorite: false, folderId: null },
              itemName,
              secret
            );
            return { item, id: row.id, type: row.type };
          } catch {
            return { item: null, id: row.id, type: row.type };
          }
        })
      );
      setState({ status: "open", key, name, items, members: data.members });
    } catch (err) {
      setState({ status: "error", message: errorText(err) });
    }
  }, [vault, userId]);

  useEffect(() => {
    void load(); // eslint-disable-line react-hooks/set-state-in-effect -- decrypting on mount
  }, [load]);

  function act(fn: () => Promise<{ error?: string }>, done: string) {
    startTransition(async () => {
      const result = await fn();
      if (result.error) return void toast.error(result.error);
      toast.success(done);
      await load();
      router.refresh();
    });
  }

  if (state.status !== "open") {
    return (
      <section className="bg-card rounded-xl border p-4 shadow-xs">
        {state.status === "loading" ? (
          <p className="text-muted-foreground flex items-center gap-2 text-sm">
            <Loader2 className="size-4 animate-spin" aria-hidden="true" /> Decrypting…
          </p>
        ) : (
          <p role="alert" className="text-destructive flex items-start gap-2 text-sm">
            <ShieldAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            {state.message}
          </p>
        )}
      </section>
    );
  }

  return (
    <section
      className="bg-card space-y-4 rounded-xl border p-4 shadow-xs"
      aria-label={`Shared vault ${state.name}`}
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-lg font-semibold">{state.name}</h2>
        <p className="text-muted-foreground text-sm">
          You&apos;re {ROLE_LABEL[vault.role].toLowerCase()} · owner{" "}
          {vault.ownerName ? `${vault.ownerName} (${vault.ownerEmail})` : vault.ownerEmail}
        </p>
      </div>

      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold">Items</h3>
          {canEdit && (
            <Button size="sm" variant="outline" onClick={() => setEditing("new")}>
              <Plus className="size-4" aria-hidden="true" /> Add item
            </Button>
          )}
        </div>
        {state.items.length === 0 ? (
          <p className="text-muted-foreground text-sm">No items yet.</p>
        ) : (
          <ul className="divide-y rounded-lg border" aria-label={`Items in ${state.name}`}>
            {state.items.map(({ item, id }) => (
              <li key={id} className="flex items-center gap-3 px-3 py-2 text-sm">
                <span className="min-w-0 flex-1 truncate font-medium">
                  {item?.name ?? "Unreadable item"}
                </span>
                {item && (
                  <Button size="sm" variant="ghost" onClick={() => setView(item)}>
                    View
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>

      {editing && (
        <SharedItemForm
          initial={editing === "new" ? null : editing}
          disabled={isPending}
          onCancel={() => setEditing(null)}
          onSave={(type, name, secret) => {
            const existing = editing === "new" ? null : editing;
            act(
              async () => {
                const id = existing?.id ?? generateItemId();
                const sealed = await sealSharedVaultItem(state.key, vault.id, {
                  id,
                  type,
                  name,
                  secret,
                });
                const input = { vaultId: vault.id, id, type, ...sealed };
                const result = existing
                  ? await updateSharedVaultItemAction(input)
                  : await createSharedVaultItemAction(input);
                if (!result.error) setEditing(null);
                return result;
              },
              existing ? "Item updated" : "Item added"
            );
          }}
        />
      )}

      <Members
        vault={vault}
        members={state.members}
        disabled={isPending}
        onAdd={(recipient, role) =>
          act(() => addSharedVaultMember(vault, userId, recipient, role), "Member added")
        }
        onRole={(member, role) =>
          act(
            () => setSharedVaultRoleAction({ vaultId: vault.id, userId: member.userId, role }),
            "Role changed"
          )
        }
        onRemove={(member) =>
          act(
            () => removeSharedVaultMemberAction({ vaultId: vault.id, userId: member.userId }),
            member.userId === userId ? "You left the vault" : "Member removed"
          )
        }
      />

      {isOwner && (
        <Button
          variant="ghost"
          size="sm"
          className="text-destructive"
          disabled={isPending}
          onClick={() => {
            if (!window.confirm(`Delete “${state.name}” and its items for everyone?`)) return;
            act(() => deleteSharedVaultAction({ vaultId: vault.id }), "Shared vault deleted");
          }}
        >
          Delete shared vault
        </Button>
      )}

      <ViewItemDialog
        item={view}
        notice={
          <>
            In the shared vault “{state.name}”.{" "}
            {canEdit ? "You can change it." : "You can view it; only editors can change it."}
          </>
        }
        onOpenChange={(open) => !open && setView(null)}
        onEdit={
          canEdit && view && (view.type === "LOGIN" || view.type === "SECURE_NOTE")
            ? () => {
                setEditing(view);
                setView(null);
              }
            : undefined
        }
        onDelete={
          canEdit && view
            ? () => {
                const id = view.id;
                setView(null);
                act(() => deleteSharedVaultItemAction({ vaultId: vault.id, id }), "Item deleted");
              }
            : undefined
        }
      />
    </section>
  );
}

/** Add or edit a login or a secure note in a shared vault. */
function SharedItemForm({
  initial,
  disabled,
  onSave,
  onCancel,
}: {
  initial: DecryptedVaultItem | null;
  disabled: boolean;
  onSave: (type: VaultItemType, name: string, secret: unknown) => void;
  onCancel: () => void;
}) {
  const [type, setType] = useState<"LOGIN" | "SECURE_NOTE">(
    initial?.type === "SECURE_NOTE" ? "SECURE_NOTE" : "LOGIN"
  );
  const login = initial?.type === "LOGIN" ? initial.secret : null;
  const note = initial?.type === "SECURE_NOTE" ? initial.secret : null;
  const [name, setName] = useState(initial?.name ?? "");
  const [username, setUsername] = useState(login?.username ?? "");
  const [password, setPassword] = useState(login?.password ?? "");
  const [url, setUrl] = useState(login?.url ?? "");
  const [notes, setNotes] = useState(login?.notes ?? note?.content ?? "");

  return (
    <form
      className="space-y-3 rounded-lg border p-3"
      aria-label={initial ? "Edit shared item" : "New shared item"}
      onSubmit={(e) => {
        e.preventDefault();
        if (!name.trim()) return;
        onSave(
          type,
          name.trim(),
          type === "LOGIN"
            ? { ...(login ?? {}), username, password, url, notes }
            : { ...(note ?? {}), content: notes }
        );
      }}
    >
      {!initial && (
        <div className="flex gap-2 text-sm" role="radiogroup" aria-label="Item type">
          {(["LOGIN", "SECURE_NOTE"] as const).map((t) => (
            <label key={t} className="flex items-center gap-1.5">
              <input
                type="radio"
                name="shared-item-type"
                checked={type === t}
                onChange={() => setType(t)}
              />
              {t === "LOGIN" ? "Login" : "Secure note"}
            </label>
          ))}
        </div>
      )}
      <Field id="shared-item-name" label="Name" value={name} onChange={setName} />
      {type === "LOGIN" && (
        <>
          <Field
            id="shared-item-username"
            label="Username"
            value={username}
            onChange={setUsername}
          />
          <Field
            id="shared-item-password"
            label="Password"
            type="password"
            value={password}
            onChange={setPassword}
          />
          <Field id="shared-item-url" label="Website" value={url} onChange={setUrl} />
        </>
      )}
      <div className="space-y-1">
        <label htmlFor="shared-item-notes" className="text-sm font-medium">
          {type === "LOGIN" ? "Notes" : "Content"}
        </label>
        <textarea
          id="shared-item-notes"
          className="border-input bg-background w-full rounded-md border px-3 py-2 text-sm"
          rows={3}
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
        />
      </div>
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={disabled || !name.trim()}>
          Save
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

function Field({
  id,
  label,
  value,
  onChange,
  type = "text",
}: {
  id: string;
  label: string;
  value: string;
  onChange: (v: string) => void;
  type?: string;
}) {
  return (
    <div className="space-y-1">
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      <Input
        id={id}
        type={type}
        autoComplete="off"
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  );
}

function Members({
  vault,
  members,
  disabled,
  onAdd,
  onRole,
  onRemove,
}: {
  vault: SharedVaultSummary;
  members: SharedVaultMemberRow[];
  disabled: boolean;
  onAdd: (recipient: ShareRecipient, role: "EDITOR" | "VIEWER") => void;
  onRole: (member: SharedVaultMemberRow, role: "EDITOR" | "VIEWER") => void;
  onRemove: (member: SharedVaultMemberRow) => void;
}) {
  const userId = useVaultUserId();
  const isOwner = vault.role === "OWNER";
  const [email, setEmail] = useState("");
  const [recipient, setRecipient] = useState<ShareRecipient | null>(null);
  const [role, setRole] = useState<"EDITOR" | "VIEWER">("VIEWER");
  const [isPending, startTransition] = useTransition();

  return (
    <div className="space-y-2">
      <h3 className="text-sm font-semibold">Members</h3>
      <ul className="divide-y rounded-lg border" aria-label={`Members of ${vault.id}`}>
        {members.map((m) => (
          <li key={m.userId} className="flex flex-wrap items-center gap-2 px-3 py-2 text-sm">
            <span className="min-w-0 flex-1 truncate">
              {m.name ? `${m.name} (${m.email})` : m.email}
              {m.userId === userId && " · you"}
            </span>
            {isOwner && m.role !== "OWNER" ? (
              <>
                <label className="sr-only" htmlFor={`role-${vault.id}-${m.userId}`}>
                  Role of {m.email}
                </label>
                <select
                  id={`role-${vault.id}-${m.userId}`}
                  className="border-input bg-background rounded-md border px-2 py-1 text-sm"
                  value={m.role}
                  disabled={disabled}
                  onChange={(e) => onRole(m, e.target.value as "EDITOR" | "VIEWER")}
                >
                  <option value="EDITOR">Editor</option>
                  <option value="VIEWER">Viewer</option>
                </select>
              </>
            ) : (
              <span className="text-muted-foreground">{ROLE_LABEL[m.role]}</span>
            )}
            {((isOwner && m.role !== "OWNER") || (!isOwner && m.userId === userId)) && (
              <Button
                size="sm"
                variant="ghost"
                disabled={disabled}
                onClick={() => onRemove(m)}
                aria-label={m.userId === userId ? "Leave this vault" : `Remove ${m.email}`}
              >
                {m.userId === userId ? "Leave" : "Remove"}
              </Button>
            )}
          </li>
        ))}
      </ul>

      {isOwner && (
        <div className="space-y-2">
          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              startTransition(async () => {
                const result = await lookupShareRecipientAction({ email });
                if ("error" in result) return void toast.error(result.error);
                setRecipient(result.recipient);
              });
            }}
          >
            <label htmlFor={`add-member-${vault.id}`} className="sr-only">
              Add a member by email
            </label>
            <Input
              id={`add-member-${vault.id}`}
              type="email"
              placeholder="Add a member by email"
              value={email}
              onChange={(e) => {
                setEmail(e.target.value);
                setRecipient(null);
              }}
            />
            <Button type="submit" variant="outline" disabled={isPending || !email}>
              Find
            </Button>
          </form>
          {recipient && (
            <div className="space-y-2 rounded-lg border p-3">
              <p className="text-sm">
                Compare this fingerprint with the one {recipient.email} sees in Settings → Sharing:
              </p>
              <KeyFingerprint
                publicKey={recipient.publicKey}
                signingPublicKey={recipient.signingPublicKey}
                label="New member's key fingerprint"
              />
              <div className="flex items-center gap-2">
                <label htmlFor={`new-role-${vault.id}`} className="text-sm">
                  Role
                </label>
                <select
                  id={`new-role-${vault.id}`}
                  className="border-input bg-background rounded-md border px-2 py-1 text-sm"
                  value={role}
                  onChange={(e) => setRole(e.target.value as "EDITOR" | "VIEWER")}
                >
                  <option value="VIEWER">Viewer (can see items)</option>
                  <option value="EDITOR">Editor (can change items)</option>
                </select>
                <Button
                  size="sm"
                  disabled={disabled}
                  onClick={() => {
                    onAdd(recipient, role);
                    setRecipient(null);
                    setEmail("");
                  }}
                >
                  Add {recipient.email}
                </Button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
