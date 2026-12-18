
(() => {
  "use strict";

  const cfg = window.SQUAD_CONFIG || {};
  const BUCKET = "player-avatars";
  const MAX_SIZE = 3 * 1024 * 1024;

  let db;
  let currentUser;
  let profileMap = new Map();
  let observer;
  let refreshing = false;

  const $ = id => document.getElementById(id);

  const escapeHTML = value => String(value ?? "").replace(/[&<>"']/g, c => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;",
    '"': "&quot;", "'": "&#39;"
  })[c]);

  function addStyles() {
    if ($("scAvatarStyles")) return;

    const style = document.createElement("style");
    style.id = "scAvatarStyles";
    style.textContent = `
      .sc-avatar {
        width: 48px;
        height: 48px;
        min-width: 48px;
        border-radius: 50%;
        object-fit: cover;
        border: 2px solid var(--lime, #c5f36b);
        background: #14251b;
      }
      .sc-avatar-small {
        width: 36px;
        height: 36px;
        min-width: 36px;
      }
      .sc-avatar-profile {
        width: 86px;
        height: 86px;
        min-width: 86px;
      }
      .sc-avatar-placeholder {
        display: grid;
        place-items: center;
        color: var(--lime, #c5f36b);
        font-weight: 800;
        font-size: 17px;
      }
      .sc-profile-card {
        display: flex;
        align-items: center;
        gap: 18px;
        flex-wrap: wrap;
        background: var(--panel, #101d16);
        border: 1px solid var(--line, #263b2e);
        border-radius: 15px;
        padding: 18px;
        margin: 18px 0;
      }
      .sc-profile-details {
        flex: 1;
        min-width: 180px;
      }
      .sc-profile-details h3 {
        margin: 0 0 5px;
        font-family: "Barlow Condensed", sans-serif;
        font-size: 24px;
      }
      .sc-profile-details p {
        margin: 0;
        color: var(--muted, #9ba99e);
        font-size: 12px;
      }
      .sc-avatar-upload {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 8px;
      }
      .sc-avatar-upload input {
        max-width: 220px;
        font-size: 11px;
      }
      .sc-avatar-status {
        width: 100%;
        font-size: 12px;
        color: var(--lime, #c5f36b);
      }
      .sc-player-identity {
        display: flex;
        align-items: center;
        gap: 11px;
        min-width: 180px;
      }
      .sc-player-identity > div {
        min-width: 0;
      }
      .sc-player-identity h4 {
        margin: 0 0 4px;
      }
    `;
    document.head.appendChild(style);
  }

  function avatarMarkup(url, name, size = "") {
    const initials = String(name || "P")
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map(x => x[0] || "")
      .join("")
      .toUpperCase();

    if (url) {
      return `<img class="sc-avatar ${size}" src="${escapeHTML(url)}"
        alt="${escapeHTML(name || "Player")}"
        loading="lazy"
        onerror="this.outerHTML='<span class=&quot;sc-avatar sc-avatar-placeholder ${size}&quot;>${escapeHTML(initials)}</span>'">`;
    }

    return `<span class="sc-avatar sc-avatar-placeholder ${size}">
      ${escapeHTML(initials)}
    </span>`;
  }

  async function loadOwnProfile() {
    const { data, error } = await db
      .from("sc_profiles")
      .select("user_id,full_name,department,position,avatar_url")
      .eq("user_id", currentUser.id)
      .maybeSingle();

    if (error) throw error;
    return data || {};
  }

  function installProfileCard(profile) {
    const dashboard = $("dashboardScreen");
    const welcome = dashboard?.querySelector(".welcome-panel");

    if (!dashboard || !welcome) return;

    let card = $("scProfileCard");

    if (!card) {
      card = document.createElement("section");
      card.id = "scProfileCard";
      card.className = "sc-profile-card";
      welcome.insertAdjacentElement("afterend", card);
    }

    const name = profile.full_name || currentUser.email;
    const department = profile.department || "University of Arusha";

    card.innerHTML = `
      ${avatarMarkup(profile.avatar_url, name, "sc-avatar-profile")}
      <div class="sc-profile-details">
        <h3>${escapeHTML(name)}</h3>
        <p>${escapeHTML(department)} · Your player identity</p>
      </div>
      <div class="sc-avatar-upload">
        <label>
          <span class="muted">Change display picture</span>
          <input id="scAvatarFile" type="file"
            accept="image/jpeg,image/png,image/webp">
        </label>
        <button id="scAvatarUpload" class="small-btn" type="button">
          UPLOAD PHOTO
        </button>
      </div>
      <div id="scAvatarStatus" class="sc-avatar-status" role="status"></div>
    `;

    $("scAvatarUpload").addEventListener("click", uploadAvatar);
  }

  async function uploadAvatar() {
    const file = $("scAvatarFile")?.files?.[0];
    const status = $("scAvatarStatus");
    const button = $("scAvatarUpload");

    if (!file) {
      status.textContent = "Choose a photo first.";
      return;
    }

    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
      status.textContent = "Use a JPG, PNG or WebP image.";
      return;
    }

    if (file.size > MAX_SIZE) {
      status.textContent = "Image must be 3 MB or smaller.";
      return;
    }

    button.disabled = true;
    status.textContent = "Uploading your picture...";

    try {
      const extension = file.type === "image/png" ? "png"
        : file.type === "image/webp" ? "webp" : "jpg";

      const path = `${currentUser.id}/${Date.now()}.${extension}`;

      const { error: uploadError } = await db.storage
        .from(BUCKET)
        .upload(path, file, {
          cacheControl: "3600",
          contentType: file.type,
          upsert: false
        });

      if (uploadError) throw uploadError;

      const { data: publicData } = db.storage
        .from(BUCKET)
        .getPublicUrl(path);

      const avatarUrl = publicData.publicUrl;

      const { error: updateError } = await db
        .from("sc_profiles")
        .update({ avatar_url: avatarUrl })
        .eq("user_id", currentUser.id);

      if (updateError) throw updateError;

      status.textContent = "Your display picture has been updated.";

      const updated = await loadOwnProfile();
      installProfileCard(updated);
      await loadPlayerProfiles();

    } catch (error) {
      console.error("Squad Command avatar error:", error);
      status.textContent = error.message || "Upload failed.";
    } finally {
      const uploadButton = $("scAvatarUpload");
      if (uploadButton) uploadButton.disabled = false;
    }
  }

  async function loadPlayerProfiles() {
    const { data, error } = await db
      .from("sc_profiles")
      .select("user_id,full_name,avatar_url");

    if (error) {
      console.warn("Could not load squad avatars:", error.message);
      return;
    }

    profileMap = new Map();

    (data || []).forEach(person => {
      const key = (person.full_name || "").trim().toLowerCase();
      if (key) profileMap.set(key, person);
    });

    decoratePlayerLists();
  }

  function decoratePlayerLists() {
    // Squad directory and player cards
    document.querySelectorAll("#dashboardContent .player-row")
      .forEach(row => {
        if (row.dataset.avatarEnhanced === "true") return;

        const heading = row.querySelector("h4");
        if (!heading) return;

        const name = heading.textContent.trim().toLowerCase();
        const person = profileMap.get(name);
        if (!person) return;

        const original = heading.parentElement;
        if (!original) return;

        const wrapper = document.createElement("div");
        wrapper.className = "sc-player-identity";

        const picture = document.createElement("span");
        picture.innerHTML = avatarMarkup(
          person.avatar_url,
          person.full_name,
          "sc-avatar-small"
        );

        original.parentElement.insertBefore(wrapper, original);
        wrapper.appendChild(picture);
        wrapper.appendChild(original);

        row.dataset.avatarEnhanced = "true";
      });

    // Full rankings table
    document.querySelectorAll("#dashboardContent tbody tr")
      .forEach(row => {
        if (row.dataset.avatarEnhanced === "true") return;

        const nameCell = row.children[1];
        if (!nameCell) return;

        const name = nameCell.textContent.trim().toLowerCase();
        const person = profileMap.get(name);
        if (!person) return;

        nameCell.innerHTML = `
          <span class="sc-player-identity">
            ${avatarMarkup(person.avatar_url, person.full_name, "sc-avatar-small")}
            <span>${escapeHTML(person.full_name)}</span>
          </span>
        `;

        row.dataset.avatarEnhanced = "true";
      });
  }

  async function refresh() {
    if (refreshing || !currentUser || !$("dashboardScreen") ||
        $("dashboardScreen").classList.contains("hidden")) return;

    refreshing = true;

    try {
      const profile = await loadOwnProfile();
      installProfileCard(profile);
      await loadPlayerProfiles();
    } catch (error) {
      console.error("Squad Command profile error:", error);
    } finally {
      refreshing = false;
    }
  }

  function watchDashboard() {
    if (observer) observer.disconnect();

    const content = $("dashboardContent");
    if (!content) return;

    observer = new MutationObserver(() => {
      decoratePlayerLists();
    });

    observer.observe(content, {
      childList: true,
      subtree: true
    });
  }

  async function init() {
    addStyles();

    if (!cfg.SUPABASE_URL || !cfg.SUPABASE_PUBLISHABLE_KEY ||
        !window.supabase) {
      console.error("Avatar module: Supabase configuration unavailable.");
      return;
    }

    // Use the same stored Supabase session as the main application.
    db = window.supabase.createClient(
      cfg.SUPABASE_URL,
      cfg.SUPABASE_PUBLISHABLE_KEY,
      {
        auth: {
          persistSession: true,
          autoRefreshToken: true,
          detectSessionInUrl: true
        }
      }
    );

    const { data, error } = await db.auth.getSession();

    if (error) {
      console.error("Avatar session error:", error);
      return;
    }

    currentUser = data.session?.user || null;

    if (currentUser) {
      watchDashboard();
      await refresh();
    }

    db.auth.onAuthStateChange((event, session) => {
      currentUser = session?.user || null;

      if (event === "SIGNED_OUT" || !currentUser) {
        if (observer) observer.disconnect();
        $("scProfileCard")?.remove();
        profileMap.clear();
        return;
      }

      if (event === "SIGNED_IN" || event === "TOKEN_REFRESHED") {
        setTimeout(() => {
          watchDashboard();
          refresh();
        }, 150);
      }
    });

    // The main app renders its dashboard after this module may have loaded.
    const dashboardObserver = new MutationObserver(() => {
      if (currentUser && $("dashboardScreen") &&
          !$("dashboardScreen").classList.contains("hidden")) {
        watchDashboard();
        refresh();
      }
    });

    dashboardObserver.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["class"]
    });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
