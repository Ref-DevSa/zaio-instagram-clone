// Instagram clone - Zaio project simulation (JS, the DOM and Firebase)
//
// Images are NOT saved in Firebase Storage (Storage needs the paid Blaze plan).
// Instead each image is resized and compressed in the browser with a <canvas>
// and saved inside the Firestore document as a data URL. Firebase Auth and
// Firestore both work on the free Spark plan, so the app costs nothing to run.

const POSTS_COLLECTION = "images";
const MAX_IMAGE_WIDTH = 1080; // same width Instagram uses for feed posts
const MAX_IMAGE_SIZE = 900 * 1024; // a Firestore document must stay under 1 MiB

// Comments live in a "comments" subcollection under each post
// (images/{postId}/comments/{commentId}), NOT inside the post document,
// because the post document is already close to 1 MiB because of the image.
const COMMENTS_COLLECTION = "comments";
const MAX_COMMENT_LENGTH = 300; // must match firestore.rules
const COMMENTS_PREVIEW = 2; // how many comments to show before "View all"

// Profile pictures live in users/{uid}.photoURL, also as a compressed data URL.
// (Firebase Auth's own photoURL field is too short to hold an image.)
const USERS_COLLECTION = "users";
const DEFAULT_AVATAR = "assets/default-avatar.svg";
const AVATAR_SIZE = 320; // square, in pixels
const MAX_AVATAR_SIZE = 100 * 1024; // must match firestore.rules

class App {
  constructor() {
    this.firestore = firebase.firestore();

    // Upload / edit modal
    this.$uploadPage = document.querySelector("#upload-page");
    this.$postForm = document.querySelector(".post-form");
    this.$form = document.querySelector(".post-form form");
    this.$fileInput = document.querySelector("#upload-file");
    this.$caption = document.querySelector("#create-caption");
    this.$imagePreview = document.querySelector("#image-preview");
    this.$status = document.querySelector("#statusMessage");
    this.$uploadFileButton = document.querySelector("#upload-button");
    this.$closeModalBtn = document.querySelector(".close-modal-btn");

    // Layout
    this.$app = document.querySelector("#app");
    this.$firebaseAuthContainer = document.querySelector("#firebaseui-auth-container");
    this.$createBtn = document.querySelector("#create");
    this.$profileBtn = document.querySelector(".profile-btn");
    this.$homeBtn = document.querySelector(".home-page");
    this.$content = document.querySelector(".content");
    this.$profileContent = document.querySelector(".profile-content");
    this.$feedPosts = document.querySelector(".feed-posts");
    this.$profilePosts = document.querySelector(".dynamic-content");

    // Profile header
    this.$authUser = document.querySelector(".auth-user");
    this.$profileName = document.querySelector(".profile-section-name");
    this.$profileUsername = document.querySelector(".row-three .username");
    this.$postCount = document.querySelector(".post-count");
    this.$sidebarUsername = document.querySelector(".sidebar-username");
    this.$sidebarName = document.querySelector(".sidebar-name");

    // Profile picture
    this.$changeAvatarBtn = document.querySelector(".change-avatar");
    this.$editProfileBtn = document.querySelector(".edit-profile");
    this.$avatarInput = document.querySelector("#avatar-file");

    // "More options" modal
    this.$moreOptionsModal = document.querySelector(".more-options-modal");
    this.$staticModal = document.querySelector(".static-modal");
    this.$dynamicModal = document.querySelector(".dynamic-modal");
    this.$editBtn = document.querySelector(".editBtn");
    this.$deleteBtn = document.querySelector(".deleteBtn");

    this.$uploadPage.style.display = "none";

    this.posts = []; // latest posts from Firestore
    this.currentPostId = null; // post whose "..." menu is open
    this.editingPostId = null; // post being edited (null = creating a new post)
    this.unsubscribePosts = null; // stops the Firestore listener on logout

    this.comments = {}; // postId -> that post's comments, oldest first
    this.unsubscribeComments = null;
    this.commentDrafts = {}; // postId -> text typed but not posted yet
    this.expandedComments = new Set(); // posts where "View all comments" is open

    this.users = {}; // uid -> { displayName, photoURL }
    this.unsubscribeUsers = null;

    this.ui = new firebaseui.auth.AuthUI(firebase.auth());
    this.addEventListeners();
    this.handleAuth();
  }

  addEventListeners() {
    this.$authUser.addEventListener("click", () => this.handleLogout());
    this.$createBtn.addEventListener("click", () => this.openCreateModal());
    this.$form.addEventListener("submit", (event) => this.handleSubmit(event));
    this.$fileInput.addEventListener("change", () => this.showPreview());
    this.$closeModalBtn.addEventListener("click", () => this.closeCreateModal());

    // Clicking the dark background (not the form itself) closes the modal
    this.$uploadPage.addEventListener("click", (event) => {
      if (event.target === this.$uploadPage) this.closeCreateModal();
    });

    this.$profileBtn.addEventListener("click", () => this.showProfile());
    this.$homeBtn.addEventListener("click", () => this.showHome());

    // Clicking your profile picture or "Edit Profile" opens the file picker
    this.$changeAvatarBtn.addEventListener("click", () => this.$avatarInput.click());
    this.$editProfileBtn.addEventListener("click", () => this.$avatarInput.click());
    this.$avatarInput.addEventListener("change", () => this.uploadAvatar());

    this.$editBtn.addEventListener("click", () => this.editPost());
    this.$deleteBtn.addEventListener("click", () => this.deletePost());

    // Close the options modal on the background or on "Cancel"
    this.$moreOptionsModal.addEventListener("click", (event) => {
      if (
        event.target === this.$moreOptionsModal ||
        event.target.textContent.trim() === "Cancel"
      ) {
        this.closeOptionsModal();
      }
    });

    // Event delegation: one listener handles every post, even posts that are
    // added to the page later by renderPosts().
    document.addEventListener("click", (event) => {
      const optionsBtn = event.target.closest(".options");
      if (optionsBtn) {
        this.openOptionsModal(optionsBtn.closest(".post"));
        return;
      }

      // The hard-coded demo posts have no data-post-id, so they are ignored
      const post = event.target.closest(".post[data-post-id]");
      if (!post) return;
      const postId = post.dataset.postId;

      if (event.target.closest(".like-btn")) {
        this.toggleLike(postId);
      } else if (event.target.closest(".post-btn")) {
        this.addComment(post);
      } else if (event.target.closest(".comment-btn")) {
        post.querySelector(".add-comment input").focus();
      } else if (event.target.closest(".view-comments")) {
        this.toggleAllComments(postId);
      } else if (event.target.closest(".delete-comment")) {
        this.deleteComment(postId, event.target.closest(".comment").dataset.commentId);
      }
    });

    // Remember what was typed in a comment box, because renderPosts() rebuilds
    // the posts every time something changes (e.g. someone else likes a post).
    document.addEventListener("input", (event) => {
      const post = event.target.closest(".add-comment") && event.target.closest(".post[data-post-id]");
      if (post) this.commentDrafts[post.dataset.postId] = event.target.value;
    });

    // Pressing Enter in a comment box posts the comment
    document.addEventListener("keydown", (event) => {
      if (event.key !== "Enter" || !event.target.closest(".add-comment")) return;
      const post = event.target.closest(".post[data-post-id]");
      if (post) {
        event.preventDefault();
        this.addComment(post);
      }
    });
  }

  // ---------- Auth ----------

  handleAuth() {
    firebase.auth().onAuthStateChanged((user) => {
      if (user) {
        this.$authUser.textContent = "Logout";
        this.showUserDetails(user);
        this.redirectToApp();
        this.listenForPosts();
      } else {
        this.stopListeningForPosts();
        this.redirectToAuth();
      }
    });
  }

  handleLogout() {
    firebase
      .auth()
      .signOut()
      .catch((error) => console.error("Error logging out:", error));
  }

  redirectToApp() {
    this.$firebaseAuthContainer.style.display = "none";
    this.$app.style.display = "block";
  }

  redirectToAuth() {
    this.$firebaseAuthContainer.style.display = "block";
    this.$app.style.display = "none";

    this.ui.start("#firebaseui-auth-container", {
      signInOptions: [firebase.auth.EmailAuthProvider.PROVIDER_ID],
    });
  }

  getDisplayName(user) {
    return user.displayName || user.email.split("@")[0];
  }

  showUserDetails(user) {
    const displayName = this.getDisplayName(user);
    this.$profileName.textContent = displayName;
    const username = displayName.toLowerCase().replace(/\s+/g, "");
    this.$profileUsername.textContent = username;
    this.$sidebarUsername.textContent = username;
    this.$sidebarName.textContent = displayName;
    this.updateMyAvatars();
  }

  // ---------- Reading posts ----------

  listenForPosts() {
    this.stopListeningForPosts();

    // onSnapshot runs again every time a post is added, edited, liked or
    // deleted, so the page updates without location.reload().
    this.unsubscribePosts = this.firestore
      .collection(POSTS_COLLECTION)
      .orderBy("timestamp", "desc")
      .onSnapshot(
        (snapshot) => {
          this.posts = snapshot.docs.map((doc) => ({
            id: doc.id,
            // "estimate" gives a time to new posts while the server timestamp is pending
            ...doc.data({ serverTimestamps: "estimate" }),
          }));
          this.renderPosts();
        },
        (error) => console.error("Error loading posts:", error)
      );

    // A collection group query reads every "comments" subcollection at once,
    // so one listener covers the comments of every post.
    this.unsubscribeComments = this.firestore.collectionGroup(COMMENTS_COLLECTION).onSnapshot(
      (snapshot) => {
        const comments = {};
        snapshot.docs.forEach((doc) => {
          const postId = doc.ref.parent.parent.id; // images/{postId}/comments/{id}
          (comments[postId] = comments[postId] || []).push({
            id: doc.id,
            ...doc.data({ serverTimestamps: "estimate" }),
          });
        });
        // Oldest first, like Instagram
        Object.values(comments).forEach((list) =>
          list.sort((a, b) => toMillis(a.timestamp) - toMillis(b.timestamp))
        );
        this.comments = comments;
        this.renderPosts();
      },
      (error) => console.error("Error loading comments:", error)
    );

    // Everyone's profile pictures, so each post can show its author's photo
    this.unsubscribeUsers = this.firestore.collection(USERS_COLLECTION).onSnapshot(
      (snapshot) => {
        const users = {};
        snapshot.docs.forEach((doc) => (users[doc.id] = doc.data()));
        this.users = users;
        this.updateMyAvatars();
        this.renderPosts();
      },
      (error) => console.error("Error loading profile pictures:", error)
    );
  }

  stopListeningForPosts() {
    if (this.unsubscribePosts) {
      this.unsubscribePosts();
      this.unsubscribePosts = null;
    }
    if (this.unsubscribeComments) {
      this.unsubscribeComments();
      this.unsubscribeComments = null;
    }
    if (this.unsubscribeUsers) {
      this.unsubscribeUsers();
      this.unsubscribeUsers = null;
    }
    this.posts = [];
    this.comments = {};
    this.users = {};
    this.updateMyAvatars();
    this.commentDrafts = {};
    this.expandedComments.clear();
    this.renderPosts();
  }

  renderPosts() {
    const user = firebase.auth().currentUser;
    const myPosts = user ? this.posts.filter((post) => post.userId === user.uid) : [];

    // If you are typing a comment, remember where, so focus can come back
    // after the posts are rebuilt below.
    const active = document.activeElement;
    const typingIn =
      active && active.closest && active.closest(".feed-posts .add-comment")
        ? { postId: active.closest(".post").dataset.postId, cursor: active.selectionStart }
        : null;

    // Home feed shows everyone's posts, the profile shows only mine
    this.$feedPosts.innerHTML = "";
    this.posts.forEach((post) => this.$feedPosts.appendChild(this.createPostElement(post)));

    this.$profilePosts.innerHTML = "";
    myPosts.forEach((post) => this.$profilePosts.appendChild(this.createPostElement(post)));

    this.$postCount.textContent = myPosts.length;

    if (typingIn) {
      const input = this.$feedPosts.querySelector(
        `.post[data-post-id="${CSS.escape(typingIn.postId)}"] .add-comment input`
      );
      if (input) {
        input.focus();
        input.setSelectionRange(typingIn.cursor, typingIn.cursor);
      }
    }
  }

  createPostElement(post) {
    const user = firebase.auth().currentUser;
    const likes = post.likes || [];
    const isLiked = user ? likes.includes(user.uid) : false;
    const name = escapeHTML(post.displayName);

    const postDiv = document.createElement("div");
    postDiv.classList.add("post");
    postDiv.dataset.postId = post.id;

    // Every value that came from a user goes through escapeHTML() so nobody can
    // inject HTML or <script> tags through a caption.
    postDiv.innerHTML = `
      <div class="header">
        <div class="profile-area">
          <div class="post-pic">
            <img alt="${name}'s profile picture" class="_6q-tv" draggable="false" src="${escapeHTML(this.avatarFor(post.userId))}" />
          </div>
          <span class="profile-name">${name}</span>
        </div>
        <div class="options optionsModal-btn">
          <div style="height: 24px; width: 24px">
            <svg aria-label="More options" fill="#262626" height="16" viewBox="0 0 48 48" width="16">
              <circle cx="8" cy="24" r="4.5"></circle>
              <circle cx="24" cy="24" r="4.5"></circle>
              <circle cx="40" cy="24" r="4.5"></circle>
            </svg>
          </div>
        </div>
      </div>
      <div class="body">
        <img alt="Photo by ${name}" class="FFVAD" decoding="auto" src="${escapeHTML(post.url)}" style="object-fit: cover" />
      </div>
      <div class="footer">
        <div class="user-actions">
          <div class="like-comment-share">
            <div class="like-btn" title="${isLiked ? "Unlike" : "Like"}">
              ${isLiked ? HEART_FILLED_ICON : HEART_ICON}
            </div>
            <div class="margin-left-small comment-btn" title="Comment">${COMMENT_ICON}</div>
            <div class="margin-left-small">${SHARE_ICON}</div>
          </div>
          <div class="bookmark">${SAVE_ICON}</div>
        </div>
        <span class="likes"><b>${likes.length}</b> ${likes.length === 1 ? "like" : "likes"}</span>
        <span class="caption">
          <span class="caption-username"><b>${name}</b></span>
          <span class="caption-text">${escapeHTML(post.caption)}</span>
        </span>
        ${this.createCommentsHTML(post)}
        <span class="posted-time">${timeAgo(post.timestamp)}</span>
      </div>
      <div class="add-comment">
        <input type="text" placeholder="Add a comment..." aria-label="Add a comment"
          maxlength="${MAX_COMMENT_LENGTH}" value="${escapeHTML(this.commentDrafts[post.id])}" />
        <button type="button" class="post-btn">Post</button>
      </div>`;

    return postDiv;
  }

  createCommentsHTML(post) {
    const user = firebase.auth().currentUser;
    const comments = this.comments[post.id] || [];
    const expanded = this.expandedComments.has(post.id);

    // Show only the newest few unless "View all" was clicked
    const shown = expanded ? comments : comments.slice(-COMMENTS_PREVIEW);

    let toggle = "";
    if (comments.length > COMMENTS_PREVIEW) {
      toggle = `<button type="button" class="view-comments">
        ${expanded ? "Hide comments" : `View all ${comments.length} comments`}
      </button>`;
    }

    const items = shown
      .map((comment) => {
        // You can delete your own comments, and any comment on your own post
        const canDelete = user && (comment.userId === user.uid || post.userId === user.uid);
        return `
          <div class="comment" data-comment-id="${escapeHTML(comment.id)}">
            <span class="comment-text"><b>${escapeHTML(comment.displayName)}</b> ${escapeHTML(comment.text)}</span>
            ${canDelete ? `<button type="button" class="delete-comment" title="Delete comment" aria-label="Delete comment">&times;</button>` : ""}
          </div>`;
      })
      .join("");

    return `<div class="comments">${toggle}${items}</div>`;
  }

  // ---------- Creating and editing posts ----------

  openCreateModal() {
    this.$uploadPage.style.display = "flex";
  }

  closeCreateModal() {
    this.$uploadPage.style.display = "none";
    this.$form.reset();
    this.$imagePreview.hidden = true;
    this.$imagePreview.removeAttribute("src");
    this.$uploadFileButton.textContent = "Upload";
    this.showStatus("");
    this.editingPostId = null;
  }

  showPreview() {
    const file = this.$fileInput.files[0];
    if (!file) return;
    this.$imagePreview.src = URL.createObjectURL(file);
    this.$imagePreview.hidden = false;
  }

  showStatus(message, color = "black") {
    this.$status.textContent = message;
    this.$status.style.color = color;
  }

  async handleSubmit(event) {
    event.preventDefault();

    const user = firebase.auth().currentUser;
    if (!user) return this.showStatus("Please log in first.", "red");

    const file = this.$fileInput.files[0];
    const caption = this.$caption.value.trim();

    if (!this.editingPostId && !file) {
      return this.showStatus("Please choose an image to upload.", "red");
    }
    if (file && !file.type.startsWith("image/")) {
      return this.showStatus("Please choose an image file.", "red");
    }

    this.$uploadFileButton.disabled = true;

    try {
      if (this.editingPostId) {
        const updates = { caption };
        if (file) {
          this.showStatus("Compressing image...");
          updates.url = await compressImage(file);
        }
        this.showStatus("Saving...");
        await this.firestore.collection(POSTS_COLLECTION).doc(this.editingPostId).update(updates);
        this.showStatus("Edit Successful", "green");
      } else {
        this.showStatus("Compressing image...");
        const url = await compressImage(file);

        this.showStatus("Uploading...");
        await this.firestore.collection(POSTS_COLLECTION).add({
          userId: user.uid,
          displayName: this.getDisplayName(user),
          caption,
          url,
          likes: [],
          timestamp: firebase.firestore.FieldValue.serverTimestamp(),
        });
        this.showStatus("Upload Successful", "green");
      }

      setTimeout(() => this.closeCreateModal(), 1000);
    } catch (error) {
      console.error("Error saving post:", error);
      this.showStatus(`Upload Unsuccessful: ${error.message}`, "red");
    } finally {
      this.$uploadFileButton.disabled = false;
    }
  }

  // ---------- "More options" modal, edit, delete ----------

  openOptionsModal(postElement) {
    const user = firebase.auth().currentUser;
    const postId = postElement.dataset.postId; // the hard-coded demo posts have no id
    const post = this.posts.find((p) => p.id === postId);
    const isMyPost = post && user && post.userId === user.uid;

    this.currentPostId = isMyPost ? postId : null;

    // Edit and Delete only show on your own posts
    this.$dynamicModal.style.display = isMyPost ? "flex" : "none";
    this.$staticModal.style.display = isMyPost ? "none" : "flex";
    this.$moreOptionsModal.style.display = "flex";
  }

  closeOptionsModal() {
    this.$moreOptionsModal.style.display = "none";
    this.currentPostId = null;
  }

  editPost() {
    const post = this.posts.find((p) => p.id === this.currentPostId);
    if (!post) return;

    this.closeOptionsModal();
    this.editingPostId = post.id;

    this.$caption.value = post.caption || "";
    this.$imagePreview.src = post.url;
    this.$imagePreview.hidden = false;
    this.$uploadFileButton.textContent = "Save";
    this.openCreateModal();
  }

  async deletePost() {
    const postId = this.currentPostId;
    this.closeOptionsModal();
    if (!postId || !confirm("Delete this post?")) return;

    try {
      const postRef = this.firestore.collection(POSTS_COLLECTION).doc(postId);

      // Firestore does NOT delete a subcollection when you delete its parent
      // document, so delete the post's comments in the same batch.
      // (A batch can hold 500 writes, which is plenty for this project.)
      const comments = await postRef.collection(COMMENTS_COLLECTION).get();
      const batch = this.firestore.batch();
      comments.forEach((comment) => batch.delete(comment.ref));

      // The image lives inside the document, so deleting the document deletes
      // the image too. onSnapshot then removes the post from the page.
      batch.delete(postRef);
      await batch.commit();
    } catch (error) {
      console.error("Error deleting post:", error);
      alert("Could not delete the post. Please try again.");
    }
  }

  // ---------- Likes ----------

  async toggleLike(postId) {
    const user = firebase.auth().currentUser;
    const post = this.posts.find((p) => p.id === postId);
    if (!user || !post) return;

    const isLiked = (post.likes || []).includes(user.uid);
    const { arrayRemove, arrayUnion } = firebase.firestore.FieldValue;

    try {
      await this.firestore
        .collection(POSTS_COLLECTION)
        .doc(postId)
        .update({ likes: isLiked ? arrayRemove(user.uid) : arrayUnion(user.uid) });
    } catch (error) {
      console.error("Error updating like:", error);
    }
  }

  // ---------- Comments ----------

  async addComment(postElement) {
    const user = firebase.auth().currentUser;
    const postId = postElement.dataset.postId;
    const input = postElement.querySelector(".add-comment input");
    const text = input.value.trim();
    if (!user || !text) return;

    // Clear the box straight away. onSnapshot shows the new comment
    // immediately, before Firestore has even confirmed it.
    input.value = "";
    delete this.commentDrafts[postId];

    try {
      await this.firestore
        .collection(POSTS_COLLECTION)
        .doc(postId)
        .collection(COMMENTS_COLLECTION)
        .add({
          userId: user.uid,
          displayName: this.getDisplayName(user),
          text: text.slice(0, MAX_COMMENT_LENGTH),
          timestamp: firebase.firestore.FieldValue.serverTimestamp(),
        });
    } catch (error) {
      console.error("Error adding comment:", error);
      // Put the text back so it isn't lost
      this.commentDrafts[postId] = text;
      this.renderPosts();
      alert("Could not post your comment. Please try again.");
    }
  }

  async deleteComment(postId, commentId) {
    if (!commentId || !confirm("Delete this comment?")) return;

    try {
      await this.firestore
        .collection(POSTS_COLLECTION)
        .doc(postId)
        .collection(COMMENTS_COLLECTION)
        .doc(commentId)
        .delete();
    } catch (error) {
      console.error("Error deleting comment:", error);
      alert("Could not delete the comment. Please try again.");
    }
  }

  toggleAllComments(postId) {
    if (this.expandedComments.has(postId)) {
      this.expandedComments.delete(postId);
    } else {
      this.expandedComments.add(postId);
    }
    this.renderPosts();
  }

  // ---------- Profile pictures ----------

  avatarFor(userId) {
    const photoURL = this.users[userId] && this.users[userId].photoURL;
    // Only accept images made by compressImage(), never a link to another site
    return typeof photoURL === "string" && photoURL.startsWith("data:image/")
      ? photoURL
      : DEFAULT_AVATAR;
  }

  // Your own picture appears in the nav bar, the sidebar and the profile page
  updateMyAvatars() {
    const user = firebase.auth().currentUser;
    const src = user ? this.avatarFor(user.uid) : DEFAULT_AVATAR;
    document.querySelectorAll(".my-avatar").forEach((img) => (img.src = src));
  }

  async uploadAvatar() {
    const user = firebase.auth().currentUser;
    const file = this.$avatarInput.files[0];
    this.$avatarInput.value = ""; // so choosing the same file again still fires "change"
    if (!user || !file) return;

    if (!file.type.startsWith("image/")) {
      alert("Please choose an image file.");
      return;
    }

    const label = this.$changeAvatarBtn.querySelector(".change-avatar-label");
    this.$changeAvatarBtn.classList.add("saving");
    label.textContent = "Saving...";
    try {
      // Square crop, small file: a profile picture is only ever shown small
      const photoURL = await compressImage(file, {
        maxWidth: AVATAR_SIZE,
        maxSize: MAX_AVATAR_SIZE,
        square: true,
      });

      // set() with merge creates users/{uid} the first time, then updates it.
      // onSnapshot then updates every picture on the page.
      await this.firestore.collection(USERS_COLLECTION).doc(user.uid).set(
        {
          displayName: this.getDisplayName(user),
          photoURL,
          updatedAt: firebase.firestore.FieldValue.serverTimestamp(),
        },
        { merge: true }
      );
    } catch (error) {
      console.error("Error saving profile picture:", error);
      alert(`Could not save your profile picture: ${error.message}`);
    } finally {
      this.$changeAvatarBtn.classList.remove("saving");
      label.textContent = "Change";
    }
  }

  // ---------- Navigation ----------

  showProfile() {
    this.$content.style.display = "none";
    this.$profileContent.style.display = "block";
  }

  showHome() {
    this.$content.style.display = "block";
    this.$profileContent.style.display = "none";
  }
}

// ---------- Helper functions ----------

// Resizes the image to maxWidth and turns it into a JPEG data URL.
// If it is still bigger than maxSize, the quality is lowered step by step.
// square: true crops the middle of the image into a square (for profile pictures).
function compressImage(file, { maxWidth = MAX_IMAGE_WIDTH, maxSize = MAX_IMAGE_SIZE, square = false } = {}) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const objectUrl = URL.createObjectURL(file);

    img.onload = () => {
      URL.revokeObjectURL(objectUrl);

      // The part of the original image to use: all of it, or the centre square
      const side = Math.min(img.width, img.height);
      const source = square
        ? { x: (img.width - side) / 2, y: (img.height - side) / 2, width: side, height: side }
        : { x: 0, y: 0, width: img.width, height: img.height };

      const scale = Math.min(1, maxWidth / source.width);
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(source.width * scale);
      canvas.height = Math.round(source.height * scale);

      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#fff"; // transparent PNGs get a white background instead of black
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(
        img,
        source.x, source.y, source.width, source.height, // from the original
        0, 0, canvas.width, canvas.height // onto the canvas
      );

      let quality = 0.8;
      let dataUrl = canvas.toDataURL("image/jpeg", quality);
      while (dataUrl.length > maxSize && quality > 0.3) {
        quality -= 0.1;
        dataUrl = canvas.toDataURL("image/jpeg", quality);
      }

      if (dataUrl.length > maxSize) {
        reject(new Error("Image is too large, please choose a smaller one."));
      } else {
        resolve(dataUrl);
      }
    };

    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error("That file is not a valid image."));
    };

    img.src = objectUrl;
  });
}

function escapeHTML(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

// Firestore timestamp -> milliseconds, used to sort comments
function toMillis(timestamp) {
  return timestamp ? timestamp.toMillis() : Date.now();
}

// Turns a Firestore timestamp into "5 MINUTES AGO", like the demo posts
function timeAgo(timestamp) {
  if (!timestamp) return "JUST NOW";

  const seconds = Math.floor((Date.now() - timestamp.toDate().getTime()) / 1000);
  const units = [
    ["DAY", 86400],
    ["HOUR", 3600],
    ["MINUTE", 60],
  ];

  for (const [unit, unitSeconds] of units) {
    const amount = Math.floor(seconds / unitSeconds);
    if (amount >= 1) return `${amount} ${unit}${amount > 1 ? "S" : ""} AGO`;
  }
  return "JUST NOW";
}

// ---------- Icons ----------

const HEART_PATH =
  "M34.6 6.1c5.7 0 10.4 5.2 10.4 11.5 0 6.8-5.9 11-11.5 16S25 41.3 24 41.9c-1.1-.7-4.7-4-9.5-8.3-5.7-5-11.5-9.2-11.5-16C3 11.3 7.7 6.1 13.4 6.1c4.2 0 6.5 2 8.1 4.3 1.9 2.6 2.2 3.9 2.5 3.9.3 0 .6-1.3 2.5-3.9 1.6-2.3 3.9-4.3 8.1-4.3m0-3c-4.5 0-7.9 1.8-10.6 5.6-2.7-3.7-6.1-5.5-10.6-5.5C6 3.1 0 9.6 0 17.6c0 7.3 5.4 12 10.6 16.5.6.5 1.3 1.1 1.9 1.7l2.3 2c4.4 3.9 6.6 5.9 7.6 6.5.5.3 1.1.5 1.6.5.6 0 1.1-.2 1.6-.5 1-.6 2.8-2.2 7.8-6.8l2-1.8c.7-.6 1.3-1.2 2-1.7C42.7 29.6 48 25 48 17.6c0-8-6-14.5-13.4-14.5z";
const HEART_FILLED_PATH =
  "M34.6 3.1c-4.5 0-7.9 1.8-10.6 5.6-2.7-3.7-6.1-5.5-10.6-5.5C6 3.1 0 9.6 0 17.6c0 7.3 5.4 12 10.6 16.5.6.5 1.3 1.1 1.9 1.7l2.3 2c4.4 3.9 6.6 5.9 7.6 6.5.5.3 1.1.5 1.6.5.6 0 1.1-.2 1.6-.5 1-.6 2.8-2.2 7.8-6.8l2-1.8c.7-.6 1.3-1.2 2-1.7C42.7 29.6 48 25 48 17.6c0-8-6-14.5-13.4-14.5z";

const HEART_ICON = `<svg aria-label="Like" fill="#262626" height="24" viewBox="0 0 48 48" width="24"><path d="${HEART_PATH}"></path></svg>`;
const HEART_FILLED_ICON = `<svg aria-label="Unlike" fill="#ed4956" height="24" viewBox="0 0 48 48" width="24"><path d="${HEART_FILLED_PATH}"></path></svg>`;
const COMMENT_ICON = `<svg aria-label="Comment" fill="#262626" height="24" viewBox="0 0 48 48" width="24"><path clip-rule="evenodd" fill-rule="evenodd" d="M47.5 46.1l-2.8-11c1.8-3.3 2.8-7.1 2.8-11.1C47.5 11 37 .5 24 .5S.5 11 .5 24 11 47.5 24 47.5c4 0 7.8-1 11.1-2.8l11 2.8c.8.2 1.6-.6 1.4-1.4zm-3-22.1c0 4-1 7-2.6 10-.2.4-.3.9-.2 1.4l2.1 8.4-8.3-2.1c-.5-.1-1-.1-1.4.2-1.8 1-5.2 2.6-10 2.6-11.4 0-20.6-9.2-20.6-20.5S12.7 3.5 24 3.5 44.5 12.7 44.5 24z"></path></svg>`;
const SHARE_ICON = `<svg aria-label="Share Post" fill="#262626" height="24" viewBox="0 0 48 48" width="24"><path d="M47.8 3.8c-.3-.5-.8-.8-1.3-.8h-45C.9 3.1.3 3.5.1 4S0 5.2.4 5.7l15.9 15.6 5.5 22.6c.1.6.6 1 1.2 1.1h.2c.5 0 1-.3 1.3-.7l23.2-39c.4-.4.4-1 .1-1.5zM5.2 6.1h35.5L18 18.7 5.2 6.1zm18.7 33.6l-4.4-18.4L42.4 8.6 23.9 39.7z"></path></svg>`;
const SAVE_ICON = `<svg aria-label="Save" fill="#262626" height="24" viewBox="0 0 48 48" width="24"><path d="M43.5 48c-.4 0-.8-.2-1.1-.4L24 29 5.6 47.6c-.4.4-1.1.6-1.6.3-.6-.2-1-.8-1-1.4v-45C3 .7 3.7 0 4.5 0h39c.8 0 1.5.7 1.5 1.5v45c0 .6-.4 1.2-.9 1.4-.2.1-.4.1-.6.1zM24 26c.8 0 1.6.3 2.2.9l15.8 16V3H6v39.9l15.8-16c.6-.6 1.4-.9 2.2-.9z"></path></svg>`;

document.addEventListener("DOMContentLoaded", () => new App());
