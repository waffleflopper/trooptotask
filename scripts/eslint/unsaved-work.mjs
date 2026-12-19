function staticString(node) {
	return node?.type === 'TemplateLiteral' && !node.expressions.length ? node.quasis[0].value.cooked : node?.value;
}

export default {
	meta: { type: 'problem', schema: [] },
	create(context) {
		function report(node) {
			context.report({
				node,
				message:
					'Use guardUnsavedWork from $lib/web/unsavedWork.svelte or onDeparture from $lib/stores/core/unsavedWork.svelte. Import other navigation functions by name.'
			});
		}
		return {
			CallExpression(node) {
				const { callee, arguments: args } = node;
				const listener = callee.property?.name ?? callee.property?.value ?? callee.name;
				const event =
					listener === 'addEventListener' ? args[0] : listener === 'on' && args[0]?.name === 'window' ? args[1] : null;
				if (staticString(event) === 'beforeunload') report(node);
			},
			"SvelteElement[name.name='svelte:window'] SvelteDirective[kind='EventHandler'][key.name.name='beforeunload']":
				report,
			"AssignmentExpression[left.property.name='onbeforeunload']": report,
			"SvelteElement[name.name='svelte:window'] SvelteAttribute[key.name='onbeforeunload']": report,
			"ImportDeclaration[source.value='$app/navigation'] > ImportSpecifier[imported.name='beforeNavigate']": report,
			"ExportNamedDeclaration[source.value='$app/navigation'] > ExportSpecifier[local.name='beforeNavigate']": report,
			"ImportDeclaration[source.value='$app/navigation'] > ImportNamespaceSpecifier": report,
			"ExportAllDeclaration[source.value='$app/navigation']": report,
			ImportExpression(node) {
				if (staticString(node.source) === '$app/navigation') report(node);
			}
		};
	}
};
