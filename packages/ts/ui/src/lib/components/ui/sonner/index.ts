export { default as Toaster } from './sonner.svelte';
// Re-export the imperative API so consumers get the Toaster + toast() from one
// place (and shells that don't dep svelte-sonner directly can still toast).
export { toast } from 'svelte-sonner';
