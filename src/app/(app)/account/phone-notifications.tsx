"use client";

import { useCallback, useEffect, useState } from "react";
import { Alert } from "@/components/forms";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { api } from "@/lib/client/api";
import { dropSubscription, pushSupport, thisDevice, turnOnPush, type DeviceList, type PushSupport } from "@/lib/client/push";
import { formatDate } from "@/lib/format";

const PATH = "/api/v1/me/devices";

function Steps({ title, steps }: { title: string; steps: string[] }) {
  return (
    <div>
      <p className="font-medium">{title}</p>
      <ol className="mt-1 list-decimal space-y-1 pl-5">{steps.map((step) => <li key={step}>{step}</li>)}</ol>
    </div>
  );
}

export function PhoneNotifications({ initial }: { initial: DeviceList }) {
  const [list, setList] = useState(initial);
  // Unknown until the page is running in the browser.
  const [support, setSupport] = useState<PushSupport | null>(null);
  const [here, setHere] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const look = useCallback(async () => {
    setSupport(pushSupport());
    setHere(await thisDevice().catch(() => null));
  }, []);
  useEffect(() => { void look(); }, [look]);

  async function run(action: () => Promise<string | null>) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      setNotice(await action());
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : "Something went wrong");
    } finally {
      await look();
      await api<DeviceList>(PATH).then(setList).catch(() => {});
      setBusy(false);
    }
  }

  const turnOn = () => run(async () => {
    if (await turnOnPush(list.publicKey!)) return "This device is on. Press Send a test to check it.";
    if (Notification.permission === "denied") return null;
    throw new Error("Nothing was changed: this device was not given permission. Press the button again and choose Allow.");
  });
  const turnOff = (id: string, isHere: boolean) => run(async () => {
    await api(`${PATH}/${id}`, { method: "DELETE" });
    if (isHere) await dropSubscription();
    return "That device is off.";
  });
  const test = (id: string) => run(async () => {
    await api(`${PATH}/${id}/test`, { method: "POST" });
    return "Test sent. It should appear within a few seconds, even with Notify OS closed.";
  });

  const on = list.devices.some((device) => device.fingerprint === here);
  return (
    <Card className="mt-4 scroll-mt-20" id="phone" data-testid="phone-notifications">
      <CardHeader>
        <CardTitle>Phone notifications</CardTitle>
        <CardDescription>Get your notifications on this phone or computer even when Notify OS is closed. The lock screen shows only that there is something new, never what it says.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4 text-sm">
        {!list.ready ? <p>Waiting for the database update. This will switch on by itself.</p>
          : !list.publicKey ? <p>Not set up yet. An administrator can turn this on in Admin, under Integrations.</p>
          : support === "install-first" ? (
            <Steps title="On an iPhone or iPad, add Notify OS to your Home Screen first" steps={["Open this page in Safari.", "Press Share, then Add to Home Screen, then Add.", "Open Notify OS from its new icon and sign in.", "Come back here and press Turn on for this device, then Allow."]} />
          ) : support === "unsupported" ? (
            <p>This browser cannot receive notifications. On Android use Chrome. On an iPhone you need iOS 16.4 or later: update it in Settings, under General, Software Update. Private windows do not work.</p>
          ) : support === "blocked" ? (
            <div className="space-y-3">
              <p role="status">Notifications from Notify OS are blocked on this device, so it cannot ask again. Allow them, then reload this page.</p>
              <Steps title="iPhone or iPad" steps={["Open Settings, then Notifications, then Notify OS.", "Switch on Allow Notifications."]} />
              <Steps title="Android or computer" steps={["Press the icon to the left of the web address, then Permissions or Site settings.", "Set Notifications to Allow. If you use the installed app, hold its icon, press App info, then Notifications."]} />
            </div>
          ) : support === "supported" && !on ? (
            <div className="space-y-2">
              <Button disabled={busy} onClick={turnOn}>{busy ? "Turning on..." : "Turn on for this device"}</Button>
              <p className="text-xs text-muted-foreground">Your phone will ask for permission: press Allow. On Android, add Notify OS to your home screen too, so it opens like an app.</p>
            </div>
          ) : null}
        {list.devices.length > 0 && (
          <ul className="divide-y rounded-lg border" aria-label="Devices that are on">
            {list.devices.map((device) => (
              <li key={device.id} className="flex flex-wrap items-center justify-between gap-3 p-3" data-testid="push-device">
                <span className="min-w-0">
                  <span className="flex flex-wrap items-center gap-2 font-medium">{device.label}{device.fingerprint === here && <Badge>This device</Badge>}</span>
                  <span className="block text-xs text-muted-foreground">On since {formatDate(device.createdAt)}. {device.lastSentAt ? `Last sent ${formatDate(device.lastSentAt)}.` : "Nothing sent yet."}</span>
                </span>
                <span className="flex gap-2">
                  <Button size="sm" variant="outline" disabled={busy} onClick={() => test(device.id)}>Send a test</Button>
                  <Button size="sm" variant="outline" disabled={busy} onClick={() => turnOff(device.id, device.fingerprint === here)}>Turn off</Button>
                </span>
              </li>
            ))}
          </ul>
        )}
        {notice && <p role="status">{notice}</p>}
        {error && <Alert>{error}</Alert>}
        <p className="text-xs text-muted-foreground">Signing out turns this device off. Turn it on again after you next sign in.</p>
      </CardContent>
    </Card>
  );
}
