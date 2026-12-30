// Firebase console > Project settings > General > Your apps > Web app. These three values are public by design.
// NEVER put a service account key or any other secret here.
window.APEX = {
  api: 'https://apex-api.dse.codes',
  firebase: {
    apiKey: '',
    authDomain: '',       // your-project.firebaseapp.com
    projectId: '',
  },
  google: false,          // true once the Google provider is switched on in Firebase
};
