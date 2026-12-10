// eslint-comments/require-description reads only script comments; Svelte markup disables live in HTML comments.
const DISABLE = /^\s*eslint-disable(?:-next-line|-line)?(?:\s|$)/;

export default {
	meta: {
		type: 'suggestion',
		schema: [],
		messages: { missing: 'Explain this eslint-disable after " -- ".' }
	},
	create(context) {
		return {
			SvelteHTMLComment(node) {
				if (DISABLE.test(node.value) && !/\s--\s*\S/.test(node.value)) context.report({ node, messageId: 'missing' });
			}
		};
	}
};
