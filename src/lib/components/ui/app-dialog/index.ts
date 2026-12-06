import Root from './app-dialog-root.svelte';
import Content from './app-dialog-content.svelte';
import Header from './app-dialog-header.svelte';
import Body from './app-dialog-body.svelte';
import Footer from './app-dialog-footer.svelte';
import TypeToConfirm from './app-dialog-type-to-confirm.svelte';
import * as Dialog from '$lib/components/ui/dialog';

const Title = Dialog.Title;
const Description = Dialog.Description;

export {
	Root,
	Content,
	Header,
	Title,
	Description,
	Body,
	Footer,
	TypeToConfirm,
	Root as AppDialog,
	Content as AppDialogContent,
	Header as AppDialogHeader,
	Body as AppDialogBody,
	Footer as AppDialogFooter
};
