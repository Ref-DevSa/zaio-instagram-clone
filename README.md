# Instagram Clone: JavaScript, DOM and Firebase

A working Instagram-style photo sharing app built with **vanilla JavaScript** and **Firebase**. Users can sign up, post photos, like, comment and set a profile picture, and every change shows up live for everyone, with no page refresh.

Built as a project simulation for the **Zaio Full Stack Web Development** course (NQF Level 5).

![Home feed with posts, likes and comments](docs/screenshots/feed.png)

<p align="center">
  <img src="docs/screenshots/profile.png" alt="Profile page with profile picture and a grid of the user's posts" width="66%">
  <img src="docs/screenshots/mobile.png" alt="The feed on a phone-sized screen" width="28%">
</p>

> Screenshots use demo data. This is a learning project and is not affiliated with Instagram or Meta.

---

## The brief

I started from a static Instagram-style page made with HTML and CSS, where every post was hard-coded. The task was to **make it work** using JavaScript, the DOM and Firebase:

- **Authentication:** users sign up, log in and log out.
- **Create posts:** upload an image with a caption.
- **Read posts:** a home feed with everyone's posts, and a profile page with only your own.
- **Update and delete posts:** but only your own.
- **Store the data in Firebase** instead of hard-coding it in the HTML.

## Features

| Feature | Details |
| --- | --- |
| 🔐 Sign up / log in / log out | Email and password with Firebase Authentication and FirebaseUI |
| 📸 Create posts | Image + caption, with a preview before uploading and status messages |
| ✏️ Edit and delete | Change a caption or image, or delete a post. Only the owner sees these options |
| ❤️ Likes | Like and unlike, with a live like count |
| 💬 Comments | Post with Enter or the Post button. Shows the newest 2 with "View all N comments". Delete your own comments, or any comment on your own post |
| 👤 Profile pictures | Click your picture to upload one. It's cropped to a square and shows on your posts, the nav bar and the sidebar |
| ⚡ Real-time updates | Firestore `onSnapshot` listeners: new posts, likes and comments appear for everyone instantly |
| 📱 Responsive | Desktop layout with sidebars, and a phone layout with a bottom nav bar |

## Tech stack

- **Frontend:** HTML, CSS and JavaScript (ES6 class, `async`/`await`, event delegation). No framework.
- **Backend:** Firebase v8: **Authentication** for accounts and **Cloud Firestore** for data.
- **Security:** Firestore security rules ([`firestore.rules`](firestore.rules)).
- **Cost:** free. Everything runs on Firebase's free **Spark** plan.

## How it works

```mermaid
flowchart LR
    U[Browser<br/>index.html + app.js] -- "sign up / log in" --> A[Firebase<br/>Authentication]
    U -- "read / write<br/>(checked by firestore.rules)" --> F[(Cloud Firestore)]
    F -- "onSnapshot:<br/>live updates" --> U
```

The whole app is one `App` class in [`app.js`](app.js). When you log in, it opens three live Firestore listeners: posts, comments and users. Whenever any of them changes, `renderPosts()` redraws the feed and the profile grid.

### Data model

```text
images/{postId}                  one document per post
  userId, displayName, caption, timestamp
  url            the image itself, as a compressed JPEG data URL
  likes          array of user ids who liked the post

images/{postId}/comments/{id}    a subcollection: one document per comment
  userId, displayName, text, timestamp

users/{uid}                      one document per user
  displayName, photoURL (compressed 320×320 JPEG), updatedAt
```

## Challenges and how I solved them

**1. Firebase Storage isn't free any more.**
Uploading images normally means Firebase Storage, which now needs the paid Blaze plan. Instead, `compressImage()` draws each image onto a `<canvas>`, resizes it (1080px wide for posts, a 320×320 square for profile pictures) and lowers the JPEG quality until it's small enough. The result is saved as a data URL inside the Firestore document, so the app runs entirely on the free plan.

**2. A Firestore document can be at most 1 MiB.**
A post holds its image, so it can already be up to ~900 KB. Comments therefore live in a **subcollection** instead of an array inside the post, and a single `collectionGroup("comments")` listener loads them all at once.

**3. Deleting a post leaves its comments behind.**
Firestore doesn't delete subcollections with their parent document. `deletePost()` deletes the post and all its comments together in one **batched write**.

**4. Security can't live only in the frontend.**
Hiding the Edit button isn't enough, because anyone can send requests from the browser console. The [Firestore rules](firestore.rules) are what actually protect the data:
- You can only create posts, comments and profile pictures as yourself.
- Only the owner can edit or delete a post, and only the caption and image can be edited.
- A like can only add or remove **your own** user id, so nobody can fake likes or remove other people's likes.
- Field names, types and sizes are checked, and timestamps must come from the server.

**5. Stopping HTML injection.**
Captions, comments and names are typed by users, so everything passes through `escapeHTML()` before it's put into `innerHTML`. Profile pictures are only shown if they are `data:image/…` URLs, so the app never loads images from other websites.

**6. Re-rendering without losing what you typed.**
The feed redraws whenever anyone likes or comments. To stop a half-written comment from disappearing, the app keeps drafts per post and puts the cursor back where it was.

## Run it yourself

1. Create a project in the [Firebase Console](https://console.firebase.google.com/) and stay on the **Spark (free)** plan.
2. **Authentication → Sign-in method:** turn on **Email/Password**.
3. **Firestore Database → Create database:** pick a location and start in production mode.
4. **Firestore Database → Rules:** paste everything from [`firestore.rules`](firestore.rules) and click **Publish**.
   Or, with the CLI: `npx firebase-tools login`, then `npx firebase-tools deploy --only firestore:rules`.
5. **Project settings → Your apps:** add a Web app and paste its config into `firebaseConfig` in `index.html`.
6. Open `index.html` with the VS Code **Live Server** extension.

> The Firebase web `apiKey` is not a secret: it only identifies the project. The data is protected by the security rules.

## Project structure

```text
index.html          page layout and the Firebase config
app.js              all the app logic (the App class and helper functions)
styles.css          desktop styles
mobile-styles.css   phone styles
firestore.rules     Firestore security rules
firebase.json       Firebase CLI config (for deploying the rules)
assets/             images used by the demo layout
docs/screenshots/   screenshots for this README
```

## What I learned

- Turning a static page into a data-driven app with the DOM: creating elements, `innerHTML` with escaping, and **event delegation** so one listener handles posts that are added later.
- Real-time data with Firestore `onSnapshot` instead of reloading the page.
- Designing a NoSQL data model around limits like Firestore's 1 MiB document size, and using subcollections and collection group queries.
- Writing **security rules** and thinking about what a user could do from the browser console, not just through the UI.
- Working around a paid service by compressing images in the browser with `<canvas>`.
- Working with Git branches and pull requests: after the first commit, every feature was built on its own branch and merged through a PR.

## What I would do next

This project is built for learning, so it has some known limits:

- **Scaling:** it loads every post, comment and user at once. A real app would use pagination (`limit()` + `startAfter()`) and only load comments for posts on screen.
- **Images:** data URLs in Firestore are fine at this size, but a real app would use a file store with a CDN, such as Firebase Storage or Cloudinary.
- **Testing:** add automated tests for the security rules with the Firebase Emulator, and UI tests.
- **Features:** following other users, saving posts, notifications, and search.

---

Made by [Ref-DevSa](https://github.com/Ref-DevSa) · Zaio Full Stack Web Development (NQF Level 5)
