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
          "To install Volunteer Hub, open this page in Safari. Tap the Share button, scroll down and select Add to Home Screen, then tap Add. If shown, leave Open as Web App enabled. Return to your Home Screen, open the Volunteer Hub app and sign in. IMPORTANT: Once signed in, open your Profile tab, scroll to the bottom to App & Notifications, tap Enable Notifications and select Allow. This ensures you can receive shift reminders, schedule changes and important volunteer updates."
      };
    }

    return {
      status: "manual-install",

      instructions:
        "Open your browser menu (usually the three dots in the upper-right corner). Select Install App or Add to Home Screen and follow the installation prompts. Once installed, open Volunteer Hub from your Home Screen and sign in. IMPORTANT: Open your Profile tab, scroll to the bottom to App & Notifications, tap Enable Notifications and select Allow to receive shift reminders, schedule changes and important volunteer updates."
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
      pwaState.registration ||
      await navigator.serviceWorker.getRegistration(
        appBase.href
      );

    if (!registration) {
      return null;
    }

    if (registration.scope !== appBase.href) {
      throw new Error(
        "Unexpected service worker scope."
      );
    }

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

   renderNotificationInterface();
  }


  /* =====================================================
     AUTHENTICATED PUSH NOTIFICATION MANAGEMENT
     ===================================================== */

    let notificationBusy = false;
  let notificationSigningOut = false;
  let notificationRegistered = false;
  let notificationOwner = null;
  let notificationStatusChecking = false;
  let notificationStatusGeneration = 0;

  function getNotificationConfig() {
    return window.BTH_CONFIG?.pushNotifications;
  }

  function getActiveNotificationAccount() {

    const state = window.BTH_STATE;

    if (
      !state ||
      state.demoMode ||
      !state.supabase ||
      !state.profile?.id ||
      state.profile.account_status !== "active"
    ) {
      return null;
    }

    return state;
  }

  function setNotificationFeedback(message, type = "") {

    const element =
      document.getElementById(
        "pwaNotificationFeedback"
      );

    if (!element) {
      return;
    }

    element.textContent = message || "";

    element.classList.toggle(
      "is-error",
      type === "error"
    );

    element.classList.toggle(
      "is-success",
      type === "success"
    );
  }

  async function callNotificationBackend(payload) {

    const account =
      getActiveNotificationAccount();

    const config =
      getNotificationConfig();

    if (!account || !config?.enabled) {
      throw new Error(
        "An active Volunteer Hub account is required."
      );
    }

    if (
      window.location.origin !==
      config.productionOrigin
    ) {
      throw new Error(
        "Open Volunteer Hub using its official website."
      );
    }

    const profileId = account.profile.id;
    const client = account.supabase;

    const { data, error } =
      await client.auth.getSession();

    if (error || !data.session?.access_token) {
      throw new Error(
        "Your session has expired. Please sign in again."
      );
    }

    if (
      data.session.user.id !== profileId ||
      getActiveNotificationAccount()?.profile.id !== profileId
    ) {
      throw new Error(
        "Your account session could not be verified."
      );
    }

    const response =
      await client.functions.invoke(
        config.functionName,
        {
          headers: {
            Authorization:
              `Bearer ${data.session.access_token}`
          },
          body: payload
        }
      );

    if (response.error) {

      let message =
        response.error.message ||
        "Notification service unavailable.";

      try {

        const details =
          await response.error.context.json();

        if (details?.error) {
          message = details.error;
        }

      } catch {
        // Retain the original error message.
      }

      throw new Error(message);
    }

    if (!response.data?.success) {
      throw new Error(
        response.data?.error ||
        "The notification operation was unsuccessful."
      );
    }

    return response.data;
  }


  /* =====================================================
     RESTORE VERIFIED DEVICE NOTIFICATION STATUS
     ===================================================== */

  async function refreshNotificationStatus() {

    if (
      notificationBusy ||
      notificationSigningOut ||
      notificationStatusChecking
    ) {
      return;
    }

    const account = getActiveNotificationAccount();
    const config = getNotificationConfig();

    if (
      !account ||
      !config?.enabled ||
      window.location.origin !== config.productionOrigin ||
      !supportsPush() ||
      (isIOS() && !isInstalled()) ||
      !pwaState.registration?.active
    ) {
      renderNotificationInterface();
      return;
    }

    const profileId = account.profile.id;
    const generation = ++notificationStatusGeneration;

    notificationStatusChecking = true;

    renderNotificationInterface();

    try {

      const subscription = await getPushSubscription();

      let registered = false;

      if (
        subscription &&
        getNotificationPermission() === "granted"
      ) {

        const result = await callNotificationBackend({
          action: "status",
          endpoint: subscription.endpoint
        });

        registered = result.registered === true;
      }

      if (
        generation !== notificationStatusGeneration ||
        getActiveNotificationAccount()?.profile.id !== profileId
      ) {
        return;
      }

      notificationRegistered = registered;
      notificationOwner = registered ? profileId : null;

    } catch (error) {

      if (
        generation === notificationStatusGeneration &&
        getActiveNotificationAccount()?.profile.id === profileId
      ) {

        notificationRegistered = false;
        notificationOwner = null;

        setNotificationFeedback(
          "Unable to verify notification status. Please try again shortly.",
          "error"
        );
      }

      console.error(
        "[BTH PWA] Notification status verification failed:",
        error
      );

    } finally {

      notificationStatusChecking = false;

      renderNotificationInterface();
    }
  }




  function renderNotificationInterface() {

    const config =
      getNotificationConfig();

    const account =
      getActiveNotificationAccount();

    const settings =
      document.getElementById(
        "pwaNotificationSettings"
      );

    const status =
      document.getElementById(
        "pwaNotificationStatus"
      );

    const enableButton =
      document.getElementById(
        "pwaEnableNotificationsButton"
      );

    const disableButton =
      document.getElementById(
        "pwaDisableNotificationsButton"
      );

    const testButton =
      document.getElementById(
        "pwaTestNotificationButton"
      );

    if (!settings || !status) {
      return;
    }

    const eligible = Boolean(
      config?.enabled &&
      account &&
      window.location.origin ===
        config.productionOrigin
    );

    setPwaVisibility(settings, eligible);

        if (!eligible) {
      notificationStatusGeneration++;
      notificationRegistered = false;
      notificationOwner = null;
      return;
    }

    if (
      notificationOwner !== account.profile.id
    ) {
      notificationRegistered = false;
      notificationOwner = null;
    }

    setPwaVisibility(enableButton, false);
    setPwaVisibility(disableButton, false);
    setPwaVisibility(testButton, false);

    if (isIOS() && !isInstalled()) {

      status.textContent =
        "Install Volunteer Hub on your Home Screen to enable push notifications.";

      return;
    }

    if (!supportsPush()) {

      status.textContent =
        "Push notifications are not supported by this browser or device.";

      return;
    }

    if (!pwaState.registration?.active) {

      status.textContent =
        "Preparing notification services. Please try again shortly.";

      return;
    }

         if (notificationStatusChecking) {

      status.textContent =
        "Verifying notification status...";

      return;
    }

    const permission =
      getNotificationPermission();

    if (permission === "denied") {

      status.textContent =
        "Notifications are blocked. Check your device notification settings.";

      setPwaVisibility(disableButton, true);

    } else if (
      permission === "granted" &&
      notificationRegistered
    ) {

      status.textContent =
        "Push notifications are enabled on this device.";

      setPwaVisibility(disableButton, true);

      setPwaVisibility(
        testButton,
        account.profile.role === "admin"
      );

    } else {

      status.textContent =
        permission === "granted"
          ? "Notification permission granted. Enable notifications to register this device."
          : "Enable notifications to receive Volunteer Hub updates on this device.";

      setPwaVisibility(enableButton, true);

      if (permission === "granted") {
        setPwaVisibility(disableButton, true);
      }
    }

    [
      enableButton,
      disableButton,
      testButton
    ].forEach((button) => {

      if (button) {
        button.disabled =
          notificationBusy ||
          notificationSigningOut;
      }

    });
  }

  async function enableDeviceNotifications() {

    if (
      notificationBusy ||
      notificationSigningOut
    ) {
      return;
    }

    const account =
      getActiveNotificationAccount();

    const config =
      getNotificationConfig();

    if (
      !account ||
      !config?.enabled ||
      window.location.origin !==
        config.productionOrigin
    ) {
      return;
    }

    notificationBusy = true;

    setNotificationFeedback(
      "Enabling notifications..."
    );

    renderNotificationInterface();

    try {

      const permission =
        await requestNotificationPermission();

      if (permission.status !== "granted") {
        throw new Error(
          "Notification permission was not granted."
        );
      }

      const subscription =
        await subscribeToPush(
          config.vapidPublicKey
        );

      await callNotificationBackend({
        action: "subscribe",
        subscription,
        deviceLabel: isIOS()
          ? "Apple mobile device"
          : "Volunteer Hub device"
      });

      notificationRegistered = true;
      notificationOwner = account.profile.id;

      setNotificationFeedback(
        "Notifications enabled successfully.",
        "success"
      );

    } catch (error) {

      notificationRegistered = false;
      notificationOwner = null;

      setNotificationFeedback(
        error.message ||
          "Unable to enable notifications.",
        "error"
      );

    } finally {

      notificationBusy = false;

      renderNotificationInterface();
    }
  }

  async function removeDeviceRegistration() {

    const subscription =
      await getPushSubscription();

    let backendError = null;
    let localError = null;

    if (subscription) {

      try {

        await callNotificationBackend({
          action: "unsubscribe",
          endpoint: subscription.endpoint
        });

      } catch (error) {

        backendError = error;

        console.warn(
          "[BTH PWA] Server deregistration failed."
        );
      }

      try {

        const removed =
          await subscription.unsubscribe();

        if (!removed) {

          const remaining =
            await getPushSubscription();

          if (remaining) {
            throw new Error(
              "Local subscription removal failed."
            );
          }
        }

      } catch (error) {

        localError = error;

        console.warn(
          "[BTH PWA] Local deregistration failed."
        );
      }
    }

    notificationStatusGeneration++;
    notificationRegistered = false;
    notificationOwner = null;

    if (localError) {
      throw new Error(
        "Unable to confirm local notification removal."
      );
    }

    if (backendError) {
      console.warn(
        "[BTH PWA] Local notifications removed; server cleanup remains pending."
      );
    }

    return {
      localRemoved: true,
      backendRemoved: !backendError
    };
  }


  async function prepareForSignOut() {

    if (
      notificationSigningOut ||
      notificationBusy
    ) {
      return {
        ready: false,
        reason: "busy"
      };
    }

    notificationSigningOut = true;
    notificationStatusGeneration++;

    renderNotificationInterface();

    try {

      const result =
        await removeDeviceRegistration();

      return {
        ready: true,
        ...result
      };

    } catch (error) {

      console.warn(
        "[BTH PWA] Sign-out notification cleanup could not be confirmed."
      );

      return {
        ready: true,
        localRemoved: false,
        backendRemoved: false
      };
    }
  }


  function finishSignOut() {

    notificationSigningOut = false;
    notificationStatusGeneration++;
    notificationRegistered = false;
    notificationOwner = null;

    setNotificationFeedback("");

    renderNotificationInterface();

    refreshNotificationStatus();
  }

  async function disableDeviceNotifications() {

    if (
      notificationBusy ||
      notificationSigningOut
    ) {
      return;
    }

    notificationBusy = true;

    setNotificationFeedback(
      "Disabling notifications..."
    );

    renderNotificationInterface();

    try {

      await removeDeviceRegistration();

      setNotificationFeedback(
        "Notifications disabled on this device.",
        "success"
      );

    } catch (error) {

      setNotificationFeedback(
        error.message ||
          "Unable to disable notifications.",
        "error"
      );

    } finally {

      notificationBusy = false;

      renderNotificationInterface();
    }
  }

  async function sendTestNotification() {

    const account =
      getActiveNotificationAccount();

    if (
      notificationBusy ||
      notificationSigningOut ||
      !notificationRegistered ||
      account?.profile.role !== "admin"
    ) {
      return;
    }

    notificationBusy = true;

    setNotificationFeedback(
      "Sending test notification..."
    );

    renderNotificationInterface();

    try {

      const result =
        await callNotificationBackend({
          action: "test"
        });

      setNotificationFeedback(
        `Push service accepted ${result.delivered} notification(s). Check your device.`,
        "success"
      );

    } catch (error) {

      setNotificationFeedback(
        error.message ||
          "Unable to send test notification.",
        "error"
      );

    } finally {

      notificationBusy = false;

      renderNotificationInterface();
    }
  }

  function initializeNotificationInterface() {

    const enableButton =
      document.getElementById(
        "pwaEnableNotificationsButton"
      );

    const disableButton =
      document.getElementById(
        "pwaDisableNotificationsButton"
      );

    const feedback =
      document.getElementById(
        "pwaNotificationFeedback"
      );

    enableButton?.addEventListener(
      "click",
      enableDeviceNotifications
    );

    disableButton?.addEventListener(
      "click",
      disableDeviceNotifications
    );

    if (
      feedback &&
      !document.getElementById(
        "pwaTestNotificationButton"
      )
    ) {

      const testButton =
        document.createElement("button");

      testButton.id =
        "pwaTestNotificationButton";

      testButton.type = "button";

      testButton.className =
        "button button-secondary button-full is-hidden";

      testButton.textContent =
        "Send Test Notification";

      feedback.before(testButton);

      testButton.addEventListener(
        "click",
        sendTestNotification
      );
    }


    const appShell =
      document.getElementById("appShell");

    if (appShell) {

      const observer =
        new MutationObserver(() => {

          renderNotificationInterface();

          if (!appShell.classList.contains("is-hidden")) {
            refreshNotificationStatus();
          }
        });

      observer.observe(appShell, {
        attributes: true,
        attributeFilter: ["class"]
      });
    }

    navigator.serviceWorker?.addEventListener(
      "controllerchange",
      refreshNotificationStatus
    );

    window.addEventListener(
      "pageshow",
      refreshNotificationStatus
    );

    document.addEventListener(
      "visibilitychange",
      () => {

        if (document.visibilityState === "visible") {
          refreshNotificationStatus();
        }
      }
    );

    window.addEventListener(
      "bth:pwa-status",
      refreshNotificationStatus
    );

    renderNotificationInterface();

    refreshNotificationStatus();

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

     initializeNotificationInterface();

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

    unsubscribeFromPush,

    enableDeviceNotifications,

    disableDeviceNotifications,

    removeDeviceRegistration,

    prepareForSignOut,

    finishSignOut,

    renderNotificationInterface,

    sendTestNotification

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
