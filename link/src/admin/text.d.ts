// wrangler puts these files into the Worker as they are.
declare module "*.css" { const text: string; export default text; }
declare module "*.html" { const text: string; export default text; }
declare module "*.client.js" { const text: string; export default text; }
