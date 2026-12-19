// iOS Safari zooms in when a focused form field has text under 16px.
const FIELDS = ['input', 'select', 'textarea'];
const UNTYPED = ['button', 'checkbox', 'color', 'file', 'hidden', 'image', 'radio', 'range', 'reset', 'submit'];
const TOUCH = 'pointer-coarse:text-base';
const SIZES_OTHER_TEXT = ['file', 'placeholder'];
const NEVER_ON_TOUCH = ['pointer-fine', 'not-pointer-coarse'];
const IGNORED_VARIANTS = [...SIZES_OTHER_TEXT, ...NEVER_ON_TOUCH].join('|');
const SMALL = new RegExp(`^(?!(?:\\S*:)?(?:${IGNORED_VARIANTS}):)(?:\\S*:)?text-(?:xs|sm)(?:\\/\\S+)?!?$`);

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
			small: `A form field with small text zooms the page on iOS. Add ${TOUCH}, or use the component in $lib/components/ui.`,
			notField: `${TOUCH} is only for form fields. Use text-sm for body and controls.`
		}
	},
	create(context) {
		const visitorKeys = context.sourceCode.visitorKeys;
		const inPrimitives = context.filename.includes('/lib/components/ui/');
		return {
			SvelteElement(node) {
				if (node.kind !== 'html' && (node.kind !== 'component' || inPrimitives)) return;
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
				const touch = classes.includes(TOUCH);
				if (!FIELDS.includes(node.name.name)) {
					const editable = node.startTag.attributes.some((attribute) => attribute.key?.name === 'contenteditable');
					if (touch && !editable) context.report({ node: node.startTag, messageId: 'notField' });
					return;
				}
				if (!touch && !UNTYPED.includes(type) && classes.some((name) => SMALL.test(name)))
					context.report({ node: node.startTag, messageId: 'small' });
			}
		};
	}
};
