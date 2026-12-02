# Instagram Clone (Zaio Project Simulation)

A project simulation from the Zaio full stack web development course (NQF Level 5): making Instagram work with **JavaScript, the DOM and Firebase**.

## Features

- Sign up, log in and log out with Firebase Authentication (email and password)
- Create a post with an image and a caption
- Edit a post's caption or image, and delete it (only your own posts)
- Like and unlike posts
- Profile pictures: click your picture (or **Edit Profile**) on the profile page to upload one. It shows on your posts, the nav bar and the sidebar
- Comment on posts (press Enter or click **Post**). You can delete your own comments, and any comment on your own post
- A home feed with everyone's posts and a profile page with only your posts
- Live updates with Firestore `onSnapshot`, so the page never needs a refresh
- A preview of the image before uploading, plus upload status messages

## Running it for free (no Firebase Storage)

Firebase Storage now needs the paid **Blaze** plan, so this project doesn't use it.

Instead, `app.js` shrinks each image in the browser with a `<canvas>`:

1. It resizes the image to a maximum width of 1080px.
2. It saves it as a JPEG and lowers the quality until the image is under 900KB.
3. It saves the image as a data URL inside the post's Firestore document.

Firebase Auth and Firestore are both included in the free **Spark** plan, so you never need to add a card.

**Trade-off:** a Firestore document can be at most 1 MiB, so very large images are compressed harder. For a real app with lots of users you would use a proper file store. For this project, Firestore is simple and free.

## Setup

1. Create a project in the [Firebase Console](https://console.firebase.google.com/) and stay on the **Spark (free)** plan.
2. Go to **Authentication > Sign-in method** and turn on **Email/Password**.
3. Go to **Firestore Database**, click **Create database**, and pick a location.
4. Publish the security rules. Use either option:
   - **Console:** copy everything in [`firestore.rules`](firestore.rules) into **Firestore Database > Rules**, then click **Publish**.
   - **CLI:** run `npx firebase-tools login`, then `npx firebase-tools deploy --only firestore:rules`. The project ID is set in `.firebaserc`.
5. Go to **Project settings > Your apps**, add a Web app, and copy the config into the `firebaseConfig` object in `index.html`.
6. Open `index.html` with the VS Code **Live Server** extension. This project uses port 5501.

> The Firebase web `apiKey` is not a secret: it only identifies the project. The data is protected by the Firestore security rules.

## Tech

HTML, CSS, JavaScript (an ES6 class), the DOM, and Firebase v8 (Auth + Firestore).

## What I learned

- Event delegation: one `document` click listener handles posts that are added later.
- Escaping user input before putting it into `innerHTML`, which prevents HTML injection.
- Using `onSnapshot` for real-time data instead of `location.reload()`.
- Writing Firestore security rules so people can only edit or delete their own posts.
- Storing comments in a subcollection (`images/{postId}/comments`) so the post document stays under 1 MiB, and reading them all with one `collectionGroup` query.
- Firestore doesn't delete a subcollection with its parent document, so deleting a post deletes its comments in the same batch.
- Working around a paid service by compressing images in the browser.
