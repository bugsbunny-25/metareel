import { mount } from 'svelte'
// Fonts are bundled (Fontsource, OFL-1.1), not loaded from Google: the same families,
// weights and styles as before, served from this origin with font-display: swap.
// Source Serif 4 is the variable font with its optical-size axis (opsz, and weight).
import '@fontsource-variable/source-serif-4/opsz.css'
import '@fontsource-variable/source-serif-4/opsz-italic.css'
import '@fontsource/source-sans-3/400.css'
import '@fontsource/source-sans-3/600.css'
import '@fontsource/source-sans-3/700.css'
// Rank numerals (Numeral.svelte).
import '@fontsource/barlow-condensed/800.css'
import './tokens.css'
import './app.css'
import App from './App.svelte'

export default mount(App, { target: document.getElementById('app') })
