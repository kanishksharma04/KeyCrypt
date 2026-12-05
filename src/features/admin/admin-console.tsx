"use client";

import { useCallback, useEffect, useState, useTransition } from "react";
import { CheckCircle2, CircleOff, Loader2, Mail, Search, TriangleAlert } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ConfirmPasswordDialog } from "@/components/shared/confirm-password-dialog";
import { REAUTH_REQUIRED_ERROR } from "@/lib/action-errors";
import {
  adminFindUserAction,
  adminSendTestEmailAction,
  adminSetUserDisabledAction,
  getAdminOverviewAction,
  type AdminOverview,
  type AdminUserRow,
} from "@/server/admin-actions";

const DATE = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});

const STATE_ICON = {
  ok: <CheckCircle2 className="size-4 text-emerald-700 dark:text-emerald-400" aria-hidden="true" />,
  warn: <TriangleAlert className="size-4 text-amber-700 dark:text-amber-300" aria-hidden="true" />,
  off: <CircleOff className="text-muted-foreground size-4" aria-hidden="true" />,
};
const STATE_LABEL = { ok: "OK", warn: "Check", off: "Off" };

/** The operator console: loads after the account password is confirmed. */
export function AdminConsole({ currentUserId }: { currentUserId: string }) {
  const [overview, setOverview] = useState<AdminOverview | null>(null);
  const [needsConfirm, setNeedsConfirm] = useState(false);
  const [error, setError] = useState<string>();

  const load = useCallback(async () => {
    const result = await getAdminOverviewAction();
    if ("error" in result) {
      if (result.error === REAUTH_REQUIRED_ERROR) setNeedsConfirm(true);
      else setError(result.error);
      return;
    }
    setNeedsConfirm(false);
    setOverview(result);
  }, []);

  useEffect(() => {
    // Loading on mount: the action may ask for the password first.
    void load(); // eslint-disable-line react-hooks/set-state-in-effect -- data fetch on mount
  }, [load]);

  if (error) {
    return (
      <p role="alert" className="text-destructive text-sm">
        {error}
      </p>
    );
  }
  if (needsConfirm || !overview) {
    return (
      <div className="space-y-3">
        <ConfirmPasswordDialog
          open={needsConfirm}
          onOpenChange={setNeedsConfirm}
          onConfirmed={() => void load()}
          title="Confirm your account password"
          description="The admin page needs a recent confirmation of your account password."
          confirmLabel="Continue"
        />
        {needsConfirm ? (
          <Button onClick={() => setNeedsConfirm(true)}>Confirm password to continue</Button>
        ) : (
          <p className="text-muted-foreground flex items-center gap-2 text-sm">
            <Loader2 className="size-4 animate-spin" aria-hidden="true" /> Loading…
          </p>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-8">
      <section aria-labelledby="accounts-heading" className="space-y-3">
        <h2 id="accounts-heading" className="text-base font-semibold">
          Accounts
        </h2>
        <dl className="grid grid-cols-3 gap-3 text-sm">
          {[
            ["Accounts", overview.userCount],
            ["New in the last 7 days", overview.newLast7Days],
            ["Disabled", overview.disabledCount],
          ].map(([label, value]) => (
            <div key={label} className="bg-card rounded-xl border p-4 shadow-xs">
              <dt className="text-muted-foreground">{label}</dt>
              <dd className="text-2xl font-semibold" data-testid={`stat-${label}`}>
                {value}
              </dd>
            </div>
          ))}
        </dl>
        <FindUser currentUserId={currentUserId} onChanged={load} />
        <h3 className="pt-2 text-sm font-semibold">Recent sign-ups</h3>
        <UserTable rows={overview.recentSignups} currentUserId={currentUserId} onChanged={load} />
      </section>

      <section aria-labelledby="signups-heading" className="space-y-2">
        <h2 id="signups-heading" className="text-base font-semibold">
          Sign-ups and invite code
        </h2>
        <p className="text-sm">
          Mode: <strong>{overview.signups.mode}</strong>
          {overview.signups.mode === "invite" &&
            (overview.signups.inviteCodeSet ? " · an invite code is set" : " · no invite code set")}
        </p>
        <p className="text-muted-foreground text-sm">
          Sign-ups and the invite code are server settings, so they can&apos;t be changed from this
          page (a stolen admin session couldn&apos;t open registration). Set <code>SIGNUPS</code> to{" "}
          <code>open</code>, <code>invite</code> or <code>closed</code>, and{" "}
          <code>SIGNUP_INVITE_CODE</code> (at least 12 characters, e.g.{" "}
          <code>openssl rand -base64 18</code>), in your hosting environment, then restart or
          redeploy. Changing the code stops the old one working; existing accounts are unaffected.
        </p>
      </section>

      <section aria-labelledby="health-heading" className="space-y-3">
        <h2 id="health-heading" className="text-base font-semibold">
          Configuration health
        </h2>
        <ul className="bg-card divide-y rounded-xl border shadow-xs" aria-label="Configuration">
          {overview.health.map((check) => (
            <li key={check.name} className="flex items-start gap-3 px-4 py-3 text-sm">
              <span className="mt-0.5">{STATE_ICON[check.state]}</span>
              <div className="min-w-0 flex-1">
                <p className="font-medium">
                  {check.name}{" "}
                  <span className="text-muted-foreground font-normal">
                    · {STATE_LABEL[check.state]}
                  </span>
                </p>
                <p className="text-muted-foreground">{check.detail}</p>
              </div>
            </li>
          ))}
          <li className="flex items-start gap-3 px-4 py-3 text-sm">
            <span className="mt-0.5">{STATE_ICON[overview.lastCronRun ? "ok" : "off"]}</span>
            <div>
              <p className="font-medium">Last scheduled cleanup run</p>
              <p className="text-muted-foreground" data-testid="last-cron-run">
                {overview.lastCronRun
                  ? DATE.format(new Date(overview.lastCronRun))
                  : "No scheduled run recorded yet."}
              </p>
            </div>
          </li>
        </ul>
      </section>

      <section aria-labelledby="test-email-heading" className="space-y-2">
        <h2 id="test-email-heading" className="text-base font-semibold">
          Test email
        </h2>
        <p className="text-muted-foreground text-sm">
          Send a short, fixed message to your own account&apos;s email address to check that this
          server can deliver email (verification, password reset and email changes depend on it).
        </p>
        <TestEmailButton onNeedsConfirm={() => setNeedsConfirm(true)} />
      </section>
    </div>
  );
}

function FindUser({ currentUserId, onChanged }: { currentUserId: string; onChanged: () => void }) {
  const [email, setEmail] = useState("");
  const [found, setFound] = useState<AdminUserRow[] | null>(null);
  const [isPending, startTransition] = useTransition();

  return (
    <div className="space-y-2">
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          startTransition(async () => {
            const result = await adminFindUserAction({ email });
            if ("error" in result) return void toast.error(result.error);
            setFound(result.user ? [result.user] : []);
          });
        }}
      >
        <label htmlFor="admin-find-email" className="sr-only">
          Find an account by email
        </label>
        <Input
          id="admin-find-email"
          type="email"
          placeholder="Find an account by email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
        <Button type="submit" variant="outline" disabled={isPending || !email}>
          <Search className="size-4" aria-hidden="true" />
          Find
        </Button>
      </form>
      {found &&
        (found.length ? (
          <UserTable
            rows={found}
            currentUserId={currentUserId}
            onChanged={async () => {
              onChanged();
              const result = await adminFindUserAction({ email });
              if (!("error" in result)) setFound(result.user ? [result.user] : []);
            }}
          />
        ) : (
          <p className="text-muted-foreground text-sm">No account uses that email.</p>
        ))}
    </div>
  );
}

/** Sends the operator a test email; the result is a toast with no SMTP details. */
function TestEmailButton({ onNeedsConfirm }: { onNeedsConfirm: () => void }) {
  const [isPending, startTransition] = useTransition();

  function send() {
    startTransition(async () => {
      const result = await adminSendTestEmailAction({});
      if ("error" in result) {
        if (result.error === REAUTH_REQUIRED_ERROR) return onNeedsConfirm();
        return void toast.error(result.error);
      }
      toast.success("Test email sent. Check your inbox (and the spam folder).");
    });
  }

  return (
    <Button type="button" variant="outline" onClick={send} disabled={isPending}>
      {isPending ? (
        <Loader2 className="size-4 animate-spin" aria-hidden="true" />
      ) : (
        <Mail className="size-4" aria-hidden="true" />
      )}
      Send a test email
    </Button>
  );
}

function UserTable({
  rows,
  currentUserId,
  onChanged,
}: {
  rows: AdminUserRow[];
  currentUserId: string;
  onChanged: () => void;
}) {
  const [isPending, startTransition] = useTransition();

  function setDisabled(row: AdminUserRow, disabled: boolean) {
    startTransition(async () => {
      const result = await adminSetUserDisabledAction({ userId: row.id, disabled });
      if (result.error) return void toast.error(result.error);
      toast.success(disabled ? `${row.email} disabled` : `${row.email} re-enabled`);
      onChanged();
    });
  }

  return (
    <div className="overflow-x-auto rounded-xl border">
      <table className="w-full text-left text-sm">
        <thead className="bg-secondary text-muted-foreground">
          <tr>
            <th className="px-3 py-2 font-medium">Account</th>
            <th className="px-3 py-2 font-medium">Created</th>
            <th className="px-3 py-2 font-medium">Status</th>
            <th className="px-3 py-2 font-medium">
              <span className="sr-only">Actions</span>
            </th>
          </tr>
        </thead>
        <tbody className="divide-y">
          {rows.map((row) => (
            <tr key={row.id}>
              <td className="px-3 py-2">
                <span className="block font-medium break-all">{row.email}</span>
                {row.name && <span className="text-muted-foreground block">{row.name}</span>}
              </td>
              <td className="px-3 py-2 whitespace-nowrap">
                {DATE.format(new Date(row.createdAt))}
              </td>
              <td className="px-3 py-2">
                {row.disabledAt ? "Disabled" : "Active"}
                {!row.verified && " · unverified"}
                {!row.hasVault && " · no vault yet"}
                {row.isAdmin && " · admin"}
              </td>
              <td className="px-3 py-2 text-right">
                {row.id !== currentUserId && (
                  <Button
                    size="sm"
                    variant={row.disabledAt ? "outline" : "ghost"}
                    disabled={isPending}
                    onClick={() => setDisabled(row, !row.disabledAt)}
                    aria-label={`${row.disabledAt ? "Re-enable" : "Disable"} ${row.email}`}
                  >
                    {row.disabledAt ? "Re-enable" : "Disable"}
                  </Button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
