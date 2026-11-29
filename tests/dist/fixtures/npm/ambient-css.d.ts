// The packed example imports the stylesheets for their side effect; TypeScript needs an exact
// ambient module for each because a .css export has no declaration file.
declare module 'axylo/style.css';
declare module 'axylo/axylo.css';
