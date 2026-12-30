import { describe, expect, it } from "vitest";
import { deviceLabel, isPushServiceAddress, pushMessage } from "../../packages/services/src/push";

describe("push service addresses", () => {
  it.each(["https://fcm.googleapis.com/fcm/send/abc", "https://web.push.apple.com/abc", "https://updates.push.services.mozilla.com/wpush/v2/abc", "https://db5p.notify.windows.com/w/?token=abc"])("accepts %s", (address) => {
    expect(isPushServiceAddress(address)).toBe(true);
  });

  it.each([
    "http://fcm.googleapis.com/fcm/send/abc", "https://localhost/abc", "https://127.0.0.1/abc", "https://169.254.169.254/latest/meta-data", "https://[::1]/", "https://10.0.0.5/",
    "https://fcm.googleapis.com.evil.test/abc", "https://evil.test/fcm.googleapis.com", "https://fcm.googleapis.com@evil.test/abc", "https://user:pass@fcm.googleapis.com/abc",
    "https://fcm.googleapis.com:8443/abc", "https://evilfcm.googleapis.com/abc", "https://push.apple.com.evil.test/", "https://evilpush.apple.com/", "https://evil.test#.push.apple.com", "https://evil.test\\.push.apple.com/", "https://permanently-removed.invalid/abc", "file:///etc/passwd", "", "nonsense",
  ])("refuses %s", (address) => expect(isPushServiceAddress(address)).toBe(false));
});

describe("what a lock screen shows", () => {
  const said = (href: string | null) => pushMessage({ id: "11111111-1111-4111-8111-111111111111", href });

  it("says which area at most, and never which record", () => {
    expect(said("/ai").body).toBe("Sekani has a message for you.");
    expect(said("/projects/abc").body).toBe("There is an update on a project.");
    expect(JSON.stringify(said("/crm/leads?q=Jane%20Doe"))).not.toMatch(/Jane|leads/);
    expect(said("/projects/abc").url).toBe("/notifications/11111111-1111-4111-8111-111111111111");
  });

  it.each(["/finance/invoices/1", "/people/leave", "/people/employees/1", "/admin/users", "/", null, "/projectsecret", "/something-new"])("says nothing about %s", (href) => {
    expect(said(href)).toMatchObject({ title: "Notify OS", body: "You have a new notification." });
  });
});

it("names a device well enough to recognise it", () => {
  expect(deviceLabel("Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148")).toBe("iPhone");
  expect(deviceLabel("Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36")).toBe("Android phone, Chrome");
  expect(deviceLabel("Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/28.0 Chrome/130.0.0.0 Mobile Safari/537.36")).toBe("Android phone, Samsung Internet");
  expect(deviceLabel("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36 Edg/140.0.0.0")).toBe("Windows computer, Edge");
  expect(deviceLabel("")).toBe("Device");
});
