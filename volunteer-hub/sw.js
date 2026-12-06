"use strict";

/* =====================================================
   BLESS THIS HOME VOLUNTEER HUB
   PWA SERVICE WORKER
   Version: 1.0.0
   ===================================================== */

const APP_NAME = "BTH Volunteer Hub";
const APP_SCOPE = self.registration.scope;

const APP_ICON = new URL(
  "assets/branding/icon-192.png",
  APP_SCOPE
).href;


/* =====================================================
   INSTALLATION
   ===================================================== */

self.addEventListener("install", (event) => {
  event.waitUntil(self.skipWaiting());
});


/* =====================================================
   ACTIVATION
   ===================================================== */

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});


/* =====================================================
   SAFE APPLICATION URL

   Prevent notification links from opening external
   websites or pages outside the Volunteer Hub.
   ===================================================== */

function getSafeAppUrl(value) {
  try {
    const url = new URL(value || "./", APP_SCOPE);

    if (
      url.origin !== self.location.origin ||
      !url.href.startsWith(APP_SCOPE)
    ) {
      return APP_SCOPE;
    }

    return url.href;
  } catch {
    return APP_SCOPE;
  }
}


/* =====================================================
   PUSH NOTIFICATIONS
   ===================================================== */

self.addEventListener("push", (event) => {
  event.waitUntil(handlePushNotification(event));
});


async function handlePushNotification(event) {
  let payload = {};

  if (event.data) {
    try {
      const parsed = event.data.json();

      if (
        parsed &&
        typeof parsed === "object" &&
        !Array.isArray(parsed)
      ) {
        payload = parsed;
      }
    } catch {
      payload = {
        body: event.data.text()
      };
    }
  }

  const title =
    typeof payload.title === "string" &&
    payload.title.trim()
      ? payload.title.slice(0, 100)
      : APP_NAME;

  const body =
    typeof payload.body === "string" &&
    payload.body.trim()
      ? payload.body.slice(0, 300)
      : "You have a new Volunteer Hub update.";

  const options = {
    body: body,
    icon: APP_ICON,

    data: {
      url: getSafeAppUrl(payload.url)
    }
  };

  if (
    typeof payload.tag === "string" &&
    payload.tag.trim()
  ) {
    options.tag = payload.tag.slice(0, 100);
  }

  await self.registration.showNotification(
    title,
    options
  );
}


/* =====================================================
   NOTIFICATION INTERACTION

   Reuse an existing Volunteer Hub window whenever
   possible instead of opening duplicate windows.
   ===================================================== */

self.addEventListener("notificationclick", (event) => {
  event.notification.close();

  event.waitUntil(
    openVolunteerHub(event.notification.data)
  );
});


async function openVolunteerHub(data) {
  const targetUrl = getSafeAppUrl(
    data && data.url
  );

  const windows = await self.clients.matchAll({
    type: "window",
    includeUncontrolled: true
  });

  for (const client of windows) {
    if (
      client.url === targetUrl &&
      "focus" in client
    ) {
      return client.focus();
    }
  }

  for (const client of windows) {
    if (
      client.url.startsWith(APP_SCOPE) &&
      "focus" in client
    ) {
      try {
        const navigatedClient =
          await client.navigate(targetUrl);

        if (navigatedClient) {
          return navigatedClient.focus();
        }
      } catch {
        // Continue to the fallback below.
      }
    }
  }

  if (self.clients.openWindow) {
    return self.clients.openWindow(targetUrl);
  }
}
