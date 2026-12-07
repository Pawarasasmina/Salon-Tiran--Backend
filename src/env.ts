import {config} from 'dotenv';
// Load configuration before modules construct middleware or read environment values.
config({path:new URL('../.env',import.meta.url)});
config({path:new URL('../../.env',import.meta.url)});
