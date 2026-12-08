// What the app is showing right now, shared by the modules that draw and change it.
// One object rather than separate exports, because an imported binding cannot be reassigned.
export const state = {
    session: undefined, // the open timer; null on the home screen (see openRoute)
    displayMode: 'normal', // the clock's unit: 'normal', 'minutes' or 'seconds'
    unstoredLink: undefined, // a just-created timer's link that this device's list could not keep
    pinAfterCreate: null, // after moving a device-only timer to the server, ask for its passcode
    shareAfterPin: false // after setting the passcode suggested on share, share the timer
};
