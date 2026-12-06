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
     PWA INSTALLATION AND DEVICE SETTINGS INTERFACE
     ===================================================== */

  let pwaInterfaceInitialized = false;
  let installationInProgress = false;

  function setPwaVisibility(element, visible) {
    if (!element) {
      return;
    }

    element.classList.toggle(
      "is-hidden",
      !visible
    );
  }

  function setPwaInstructions(element, message) {
    if (!element) {
      return;
    }

    element.textContent = message || "";

    setPwaVisibility(
      element,
      Boolean(message)
    );
  }

  function renderPwaInterface() {

    const status = getStatus();

    const authPanel =
      document.getElementById("pwaAuthInstallPanel");

    const authButton =
      document.getElementById("pwaAuthInstallButton");

    const authInstructions =
      document.getElementById("pwaAuthInstallInstructions");

    const deviceSettings =
      document.getElementById("pwaDeviceSettings");

    const installationStatus =
      document.getElementById("pwaInstallationStatus");

    const profileButton =
      document.getElementById("pwaProfileInstallButton");

    const profileInstructions =
      document.getElementById("pwaProfileInstallInstructions");

    const notificationSettings =
      document.getElementById("pwaNotificationSettings");

    const canOfferInstallation =
      status.secureContext &&
      status.serviceWorkerSupported &&
      !status.registrationError &&
      !status.installed;

    setPwaVisibility(
      authPanel,
      canOfferInstallation
    );

    setPwaVisibility(
      deviceSettings,
      true
    );

    setPwaVisibility(
      profileButton,
      canOfferInstallation
    );

    if (installationStatus) {

      if (status.installed) {

        installationStatus.textContent =
          "Volunteer Hub is installed on this device.";

      } else if (!status.secureContext) {

        installationStatus.textContent =
          "App installation requires a secure connection.";

      } else if (!status.serviceWorkerSupported) {

        installationStatus.textContent =
          "App installation is not supported by this browser.";

      } else if (status.registrationError) {

        installationStatus.textContent =
          "App installation is temporarily unavailable.";

      } else if (!status.serviceWorkerRegistered) {

        installationStatus.textContent =
          "Preparing Volunteer Hub for installation...";

      } else {

        installationStatus.textContent =
          "You are currently using Volunteer Hub in your browser.";

      }
    }

    if (authButton) {
      authButton.disabled =
        installationInProgress ||
        !status.serviceWorkerRegistered;
    }

    if (profileButton) {
      profileButton.disabled =
        installationInProgress ||
        !status.serviceWorkerRegistered;
    }

    if (status.installed) {

      setPwaInstructions(
        authInstructions,
        ""
      );

      setPwaInstructions(
        profileInstructions,
        ""
      );
    }

    /*
     * Notification controls remain hidden until the
     * secure notification backend is configured.
     */

    setPwaVisibility(
      notificationSettings,
      false
    );
  }


  /* =====================================================
     HANDLE INSTALLATION BUTTON
     ===================================================== */

  async function handlePwaInstallation(instructionsId) {

    if (installationInProgress) {
      return;
    }

    const instructions =
      document.getElementById(instructionsId);

    installationInProgress = true;

    setPwaInstructions(
      instructions,
      ""
    );

    renderPwaInterface();

    try {

      const result = await installApp();

      switch (result.status) {

        case "already-installed":

          setPwaInstructions(
            instructions,
            "Volunteer Hub is already installed."
          );

          break;

        case "accepted":

          setPwaInstructions(
            instructions,
            "Installation accepted. Open Volunteer Hub from your Home Screen or applications menu when available."
          );

          break;

        case "dismissed":

          setPwaInstructions(
            instructions,
            "Installation cancelled. You can install Volunteer Hub at any time."
          );

          break;

        case "manual-install":

          setPwaInstructions(
            instructions,
            result.instructions
          );

          break;

        default:

          setPwaInstructions(
            instructions,
            "Please use your browser menu to install Volunteer Hub, if available."
          );

          break;
      }

    } catch (error) {

      console.error(
        "[BTH PWA] Installation failed:",
        error
      );

      setPwaInstructions(
        instructions,
        "Installation could not be completed. Please try again or use your browser's installation menu."
      );

    } finally {

      installationInProgress = false;

      renderPwaInterface();

    }
  }


  /* =====================================================
     INITIALIZE PWA INTERFACE
     ===================================================== */

  function initializePwaInterface() {

    if (pwaInterfaceInitialized) {
      return;
    }

    pwaInterfaceInitialized = true;

    const authButton =
      document.getElementById("pwaAuthInstallButton");

    const profileButton =
      document.getElementById("pwaProfileInstallButton");

    if (authButton) {

      authButton.addEventListener(
        "click",
        function () {
          handlePwaInstallation(
            "pwaAuthInstallInstructions"
          );
        }
      );
    }

    if (profileButton) {

      profileButton.addEventListener(
        "click",
        function () {
          handlePwaInstallation(
            "pwaProfileInstallInstructions"
          );
        }
      );
    }

    window.addEventListener(
      "bth:pwa-status",
      renderPwaInterface
    );

    window.addEventListener(
      "pageshow",
      renderPwaInterface
    );

    document.addEventListener(
      "visibilitychange",
      function () {

        if (document.visibilityState === "visible") {
          renderPwaInterface();
        }

      }
    );

    renderPwaInterface();
  }

  /* =====================================================
     INITIALIZATION
     ===================================================== */

    async function initialize() {

    if (pwaState.initialized) {
      return getStatus();
    }

    pwaState.initialized = true;

    initializePwaInterface();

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
