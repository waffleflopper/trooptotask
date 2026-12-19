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
			"CallExpression[callee.name='addEventListener'][arguments.0.value='beforeunload']": report,
			"SvelteElement[name.name='svelte:window'] SvelteDirective[kind='EventHandler'][key.name.name='beforeunload']":
				report,
			"CallExpression[callee.property.name='addEventListener'][arguments.0.value='beforeunload']": report,
			"AssignmentExpression[left.property.name='onbeforeunload']": report,
			"SvelteElement[name.name='svelte:window'] SvelteAttribute[key.name='onbeforeunload']": report,
			"ImportDeclaration[source.value='$app/navigation'] > ImportSpecifier[imported.name='beforeNavigate']": report,
			"ExportNamedDeclaration[source.value='$app/navigation'] > ExportSpecifier[local.name='beforeNavigate']": report,
			"ImportDeclaration[source.value='$app/navigation'] > ImportNamespaceSpecifier": report,
			"ExportAllDeclaration[source.value='$app/navigation']": report,
			"ImportExpression[source.value='$app/navigation']": report
		};
	}
};
