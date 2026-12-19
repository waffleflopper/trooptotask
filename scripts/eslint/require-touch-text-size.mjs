// iOS Safari zooms in when a focused form field has text under 16px.
const FIELDS = ['input', 'select', 'textarea'];
const UNTYPED = ['button', 'checkbox', 'color', 'file', 'hidden', 'image', 'radio', 'range', 'reset', 'submit'];
const TOUCH = 'pointer-coarse:text-base';
// `file:` and `placeholder:` size other text than the field's value.
const SMALL = /^(?!(?:\S*:)?(?:file|placeholder):)(?:\S*:)?text-(?:xs|sm)(?:\/\S+)?!?$/;

function strings(node, visitorKeys, found = []) {
	if (!node) return found;
	if (node.type === 'Literal' && typeof node.value === 'string') found.push(node.value);
	if (node.type === 'TemplateElement') found.push(node.value.raw);
	for (const key of visitorKeys[node.type] ?? [])
		for (const child of [node[key]].flat()) strings(child, visitorKeys, found);
	return found;
}

export default {
	meta: {
		type: 'problem',
		schema: [],
		messages: {
			small: 'A form field with small text zooms the page on iOS. Use the component in $lib/components/ui.'
		}
	},
	create(context) {
		const visitorKeys = context.sourceCode.visitorKeys;
		return {
			SvelteElement(node) {
				if (node.kind !== 'html' || !FIELDS.includes(node.name.name)) return;
				const text = [];
				let type;
				for (const attribute of node.startTag.attributes) {
					if (attribute.type === 'SvelteDirective' && attribute.kind === 'Class') text.push(attribute.key.name.name);
					if (attribute.type !== 'SvelteAttribute') continue;
					if (attribute.key.name === 'type') type = attribute.value[0]?.value;
					if (attribute.key.name !== 'class') continue;
					for (const part of attribute.value) {
						if (part.type === 'SvelteLiteral') text.push(part.value);
						else text.push(...strings(part.expression, visitorKeys));
					}
				}
				const classes = text.join(' ').split(/\s+/);
				if (!classes.includes(TOUCH) && !UNTYPED.includes(type) && classes.some((name) => SMALL.test(name)))
					context.report({ node: node.startTag, messageId: 'small' });
			}
		};
	}
};
