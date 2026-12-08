# Développement

Notes sur l'API de scripts d'Affinity 3, vérifiées en lançant des sondes dans Affinity (interface en français).

## Source de l'API
Les modules (`/document.js`, `/commands.js`, `/nodes.js`…) se trouvent dans `/Applications/Affinity.app/Contents/Resources/JSLib`, avec un dossier `examples/`.

## Unités et transformations
- `node.lineWeight` est en pixels du document : mm = poids × 25,4 / `doc.dpi`.
- `lineStyleDescriptor.isScale` correspond à « Mettre à l'échelle de l'objet ». L'épaisseur sur le papier vaut alors poids × √|det(domainTransform × transform)|.
- `Transform.data` est en ligne : `[a, c, tx, b, d, ty]` (l'ordre SVG est `[a, b, c, d, e, f]`).
- Les plans de travail sont des `ShapeNode` avec des enfants : parcourir récursivement tout nœud qui a un `firstChild`.

## Commandes
- `DocumentCommand.createTransform(sel, xf)` applique `xf` dans l'espace de la planche (nouveau global = xf × ancien global). Pour remettre à zéro la transformation locale d'un nœud : dom × local⁻¹ × dom⁻¹.
- `createSetCurves(node.curvesInterface, pc)` prend des courbes dans l'espace local du nœud. Les deux commandes dans un même `CompoundCommandBuilder` = une seule étape d'annulation.
- Étirement venant d'un groupe parent : global = dom × local, puis `setCurves(pc · global)` + `createTransform(global⁻¹)`. Vérifié : étirement 3,00 → 1,00, forme inchangée.
- Décocher « Mettre à l'échelle de l'objet » : reconstruire avec `LineStyleDescriptor.create(lineStyle, {frontArrow, backArrow, pressure, isBehind, isScale: false, strokeAlignment})` puis `createSetLineStyleDescriptor`. Bouts et jointures sont conservés.
- Renommer : `node.userDescription = …` (une étape d'historique). Il n'y a pas de setter `description`.
- Les références de nœud peuvent devenir invalides après un groupement ou une insertion : retrouver le nœud par `node.nodeId` avant de le supprimer.
- Modifier `doc.selection` ajoute une étape d'historique (« Définir la sélection active ») : à compter lors d'une annulation. `doc.undo()` existe.

## Insertion de nœuds
- `AddChildNodesCommandBuilder.setInsertionTarget(node)` seul insère **dans** le nœud (même un document incorporé).
- `InsertionMode.Top` ignore la cible et insère dans le plan de travail **actif**.
- Recette qui marche : cible = `node.parent` + `InsertionMode.Inside_AtFront`, puis `DocumentCommand.createMoveNodes(sel, node, NodeMoveType.After, NodeChildType.Main)` (énumérations de `affinity:dom`) pour se placer juste au-dessus de `node`.
- Les courbes d'un nouveau `PolyCurveNodeDefinition` sont lues en coordonnées de **planche**, quel que soit le parent (Affinity ajoute une transformation compensatoire).

## Documents incorporés (SVG/PDF placés)
- `createConvertToCurves` ne fait rien et « Convertir en courbes » est grisé.
- `Document.load(e.imageFilePath)` → `PERMISSION_DENIED`.
- `e.imageResourceInterface.saveOriginalFile(chemin)` puis `File.readAll` fonctionne : c'est ce qu'utilise `EmbeddedSvgToGroup.js`. Correspondance : viewport SVG → `e.baseBox` → `e.baseToSpreadTransform`.

## Énumérations natives
`InsertionMode`, `WindingOrder.OddEven/NonZero`, `NodeMoveType`, `LineCap`… sont des objets de type fonction : leurs noms sont dans `E.keys`. `Object.keys` et `JSON.stringify` n'affichent rien.

## Dialogues et minuteries
- `setTimeout(ms, cb)` de `/timers.js` fonctionne (attention à l'ordre des arguments).
- Les boutons d'un dialogue `runModal` peuvent modifier `doc.selection` en direct.

## Méthode de test
- Toujours tester dans un document **avec plans de travail** et à une résolution **autre que 300 dpi** : une page simple à 300 dpi cache les erreurs d'espace de coordonnées.
- L'Éditeur de script est un panneau flottant, visible seulement quand Affinity est au premier plan.
- Cliquer deux fois dans le code avant ⌘A / ⌘V, sinon le collage arrive dans le document comme cadre de texte (annuler avec Édition › Annuler Coller).
- Copier un script depuis le terminal avec `LC_ALL=en_US.UTF-8 pbcopy < script.js`, sinon les accents sont abîmés.
- Le panneau de sortie est petit : garder les sorties de sonde courtes.
