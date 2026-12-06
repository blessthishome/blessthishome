"use strict";

/* =====================================================
   BLESS THIS HOME VOLUNTEER HUB
   PWA CONTROLLER
   Version: 1.0.0
   ===================================================== */

(function () {

  const scriptUrl = document.currentScript.src;

  const appBase = new URL("../", scriptUrl);

  const serviceWorkerUrl = new URL(
    "sw.js",
    appBase
  );

  const pwaState = {
    initialized: false,
    registration: null,
    installPrompt: null,
    registrationError: null
  };


  /* =====================================================
     DEVICE AND BROWSER DETECTION
     ===================================================== */

  function isIOS() {
    return (
      /iPad|iPhone|iPod/.test(navigator.userAgent) ||
      (
        navigator.platform === "MacIntel" &&
        navigator.maxTouchPoints > 1
      )
    );
  }

  function isInstalled() {
    return (
      window.matchMedia(
        "(display-mode: standalone)"
      ).matches ||
      navigator.standalone === true
    );
  }

  function supportsServiceWorker() {
    return (
      window.isSecureContext &&
      "serviceWorker" in navigator
    );
  }

  function supportsPush() {
    return (
      supportsServiceWorker() &&
      "PushManager" in window &&
      "Notification" in window
    );
  }

  function getNotificationPermission() {
    if (!("Notification" in window)) {
      return "unsupported";
    }

    return Notification.permission;
  }


  /* =====================================================
     APPLICATION STATUS
     ===================================================== */

  function getStatus() {
    return {
      initialized: pwaState.initialized,

      installed: isInstalled(),

      ios: isIOS(),

      secureContext: window.isSecureContext,

      serviceWorkerSupported:
        supportsServiceWorker(),

      serviceWorkerRegistered:
        Boolean(pwaState.registration),

      pushSupported:
        supportsPush(),

      notificationPermission:
        getNotificationPermission(),

      installPromptAvailable:
        Boolean(pwaState.installPrompt),

      registrationError:
        pwaState.registrationError,

      appScope:
        appBase.href
    };
  }

  function notifyStatusChange() {
    window.dispatchEvent(
      new CustomEvent("bth:pwa-status", {
        detail: getStatus()
      })
    );
  }


  /* =====================================================
     INSTALLATION EVENTS
     ===================================================== */

  window.addEventListener(
    "beforeinstallprompt",
    function (event) {
      event.preventDefault();

      pwaState.installPrompt = event;

      notifyStatusChange();
    }
  );

  window.addEventListener(
    "appinstalled",
    function () {
      pwaState.installPrompt = null;

      notifyStatusChange();
    }
  );

  const displayMode = window.matchMedia(
    "(display-mode: standalone)"
  );

  if (displayMode.addEventListener) {
    displayMode.addEventListener(
      "change",
      notifyStatusChange
    );
  }


  /* =====================================================
     SERVICE WORKER REGISTRATION
     ===================================================== */

  async function registerServiceWorker() {
    if (!supportsServiceWorker()) {
      return null;
    }

    try {
      const registration =
        await navigator.serviceWorker.register(
          serviceWorkerUrl.href,
          {
            scope: appBase.href
          }
        );

      pwaState.registration = registration;
      pwaState.registrationError = null;

      notifyStatusChange();

      return registration;

    } catch (error) {

      pwaState.registrationError =
        error.message || "Registration failed.";

      console.error(
        "[BTH PWA] Service worker registration failed:",
        error
      );

      notifyStatusChange();

      return null;
    }
  }


  /* =====================================================
     INSTALL APPLICATION
     ===================================================== */

  async function installApp() {
    if (isInstalled()) {
      return {
        status: "already-installed"
      };
    }

    if (pwaState.installPrompt) {
      const prompt = pwaState.installPrompt;

      pwaState.installPrompt = null;

      try {
        await prompt.prompt();

        const choice = await prompt.userChoice;

        return {
          status: choice.outcome
        };

      } finally {
        notifyStatusChange();
      }
    }

    if (isIOS()) {
      return {
        status: "manual-install",

        instructions:
          "Open the Share menu and select Add to Home Screen."
      };
    }

    return {
      status: "manual-install",

      instructions:
        "Open your browser menu and select Install app or Add to Home Screen, if available."
    };
  }


  /* =====================================================
     NOTIFICATION PERMISSION

     Must be called directly from a user interaction.
     ===================================================== */

  async function requestNotificationPermission() {

    if (isIOS() && !isInstalled()) {
      return {
        status: "installation-required"
      };
    }

    if (!supportsPush()) {
      return {
        status: "unsupported"
      };
    }

    if (Notification.permission === "denied") {
      return {
        status: "denied"
      };
    }

    if (Notification.permission === "granted") {
      return {
        status: "granted"
      };
    }

    const permission =
      await Notification.requestPermission();

    notifyStatusChange();

    return {
      status: permission
    };
  }


  /* =====================================================
     ACTIVE SERVICE WORKER
     ===================================================== */

  async function getActiveRegistration() {

    const registration = pwaState.registration;

    if (!registration) {
      throw new Error(
        "The Volunteer Hub service worker is not registered."
      );
    }

    if (!registration.active) {
      throw new Error(
        "The Volunteer Hub is still initializing. Please try again shortly."
      );
    }

    return registration;
  }


  /* =====================================================
     VAPID PUBLIC KEY CONVERSION
     ===================================================== */

  function decodePublicKey(value) {

    const padding = "=".repeat(
      (4 - value.length % 4) % 4
    );

    const base64 = (value + padding)
      .replace(/-/g, "+")
      .replace(/_/g, "/");

    const raw = window.atob(base64);

    const output = new Uint8Array(raw.length);

    for (let i = 0; i < raw.length; i++) {
      output[i] = raw.charCodeAt(i);
    }

    return output;
  }


  /* =====================================================
     EXISTING DEVICE SUBSCRIPTION
     ===================================================== */

  async function getPushSubscription() {

    if (!supportsPush()) {
      return null;
    }

    const registration =
      await getActiveRegistration();

    return registration.pushManager.getSubscription();
  }


  /* =====================================================
     CREATE DEVICE PUSH SUBSCRIPTION

     The public VAPID key will be supplied by our
     notification configuration in a later step.
     ===================================================== */

  async function subscribeToPush(publicKey) {

    if (!supportsPush()) {
      throw new Error(
        "Push notifications are not supported on this device."
      );
    }

    if (isIOS() && !isInstalled()) {
      throw new Error(
        "Install the Volunteer Hub on your Home Screen first."
      );
    }

    if (Notification.permission !== "granted") {
      throw new Error(
        "Notification permission has not been granted."
      );
    }

    if (
      typeof publicKey !== "string" ||
      !publicKey.trim()
    ) {
      throw new Error(
        "Notification configuration is not available."
      );
    }

    const applicationServerKey =
      decodePublicKey(publicKey.trim());

    if (
      applicationServerKey.length !== 65 ||
      applicationServerKey[0] !== 4
    ) {
      throw new Error(
        "Invalid notification public key."
      );
    }

    const registration =
      await getActiveRegistration();

    let subscription =
      await registration.pushManager.getSubscription();

    if (subscription) {

      const existingKey =
        subscription.options.applicationServerKey;

      if (existingKey) {

        const bytes = new Uint8Array(existingKey);

        const matches =
          bytes.length === applicationServerKey.length &&
          bytes.every(
            (value, index) =>
              value === applicationServerKey[index]
          );

        if (!matches) {
          throw new Error(
            "The existing notification subscription uses a different public key."
          );
        }
      }

      return subscription.toJSON();
    }

    subscription =
      await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: applicationServerKey
      });

    notifyStatusChange();

    return subscription.toJSON();
  }


  /* =====================================================
     REMOVE LOCAL DEVICE SUBSCRIPTION
     ===================================================== */

  async function unsubscribeFromPush() {

    const subscription =
      await getPushSubscription();

    if (!subscription) {
      return false;
    }

    const removed =
      await subscription.unsubscribe();

    notifyStatusChange();

    return removed;
  }


  /* =====================================================
     INITIALIZATION
     ===================================================== */

  async function initialize() {

    if (pwaState.initialized) {
      return getStatus();
    }

    pwaState.initialized = true;

    await registerServiceWorker();

    notifyStatusChange();

    return getStatus();
  }


  /* =====================================================
     PUBLIC PWA INTERFACE
     ===================================================== */

  window.BTHPWA = Object.freeze({

    initialize,

    getStatus,

    isIOS,

    isInstalled,

    supportsPush,

    installApp,

    requestNotificationPermission,

    getPushSubscription,

    subscribeToPush,

    unsubscribeFromPush

  });


  /* =====================================================
     STARTUP
     ===================================================== */

  if (document.readyState === "loading") {

    document.addEventListener(
      "DOMContentLoaded",
      initialize,
      { once: true }
    );

  } else {

    initialize();

  }

})();
