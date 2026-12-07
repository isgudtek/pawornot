import {initApp} from './app.ts'

const root = document.getElementById('app')
if (root) void initApp(root, 'expanded')
