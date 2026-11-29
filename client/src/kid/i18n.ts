// UI translation for the fixed app text (AI text already comes in the chosen
// language). A small DOM translator swaps known English strings for the chosen
// language and keeps the original, so switching back restores English.

type Lang = "de" | "es" | "fr";
type Row = [string, string, string, string]; // en, de, es, fr

const ROWS: Row[] = [
  // Navigation + settings
  ["Explore", "Entdecken", "Explorar", "Explorer"],
  ["Imagine", "Ausdenken", "Imaginar", "Imaginer"],
  ["Paint", "Malen", "Pintar", "Peindre"],
  ["Settings", "Einstellungen", "Ajustes", "Réglages"],
  ["Settings for grown-ups", "Einstellungen für Erwachsene", "Ajustes para adultos", "Réglages pour les grands"],
  ["For grown-ups", "Für Erwachsene", "Para adultos", "Pour les grands"],
  ["Language", "Sprache", "Idioma", "Langue"],
  ["Buddy reads out loud", "Buddy liest vor", "Buddy lee en voz alta", "Buddy lit à voix haute"],
  ["Show how it works", "Zeigen, wie es funktioniert", "Mostrar cómo funciona", "Montrer comment ça marche"],
  ["Reset progress", "Fortschritt zurücksetzen", "Reiniciar progreso", "Réinitialiser la progression"],
  ["Tap again to reset all stars and badges", "Nochmal tippen: alle Sterne und Abzeichen löschen", "Toca otra vez para borrar estrellas e insignias", "Touche encore pour effacer étoiles et badges"],
  ["Progress reset", "Fortschritt zurückgesetzt", "Progreso reiniciado", "Progression réinitialisée"],
  ["Pictures by F13 Espresso. Understanding by Gemini, voice by Gradium, facts by Tavily.", "Bilder von F13 Espresso. Verstehen mit Gemini, Stimme von Gradium, Fakten von Tavily.", "Dibujos de F13 Espresso. Comprensión con Gemini, voz de Gradium, datos de Tavily.", "Images par F13 Espresso. Compréhension par Gemini, voix par Gradium, faits par Tavily."],
  // Home
  ["Snap anything. See how it works.", "Fotografiere alles. Sieh, wie es funktioniert.", "Fotografía lo que sea. Mira cómo funciona.", "Photographie tout. Découvre comment ça marche."],
  ["Take a photo, say a question, or pick an idea. I draw it, name every part, and turn it into a game.", "Mach ein Foto, stell eine Frage oder wähle eine Idee. Ich zeichne es, benenne jedes Teil und mache ein Spiel daraus.", "Haz una foto, di una pregunta o elige una idea. Lo dibujo, nombro cada parte y lo convierto en un juego.", "Prends une photo, pose une question ou choisis une idée. Je le dessine, je nomme chaque partie et j'en fais un jeu."],
  ["Drop a photo here", "Foto hier ablegen", "Suelta una foto aquí", "Dépose une photo ici"],
  ["or click to choose one", "oder klicken zum Auswählen", "o haz clic para elegir una", "ou clique pour en choisir une"],
  ["Camera", "Kamera", "Cámara", "Caméra"],
  ["Upload", "Hochladen", "Subir", "Importer"],
  ["Start exploring", "Los geht's", "Empezar a explorar", "C'est parti"],
  ["No photo? Start with one of these", "Kein Foto? Starte mit einer Idee", "¿Sin foto? Empieza con una de estas", "Pas de photo ? Commence par une idée"],
  ["Ask something (optional) — or tap", "Frag etwas (optional) – oder tippe", "Pregunta algo (opcional) o toca", "Pose une question (facultatif) ou touche"],
  ["Listening… tap ⏹ when done", "Ich höre zu… tippe ⏹, wenn du fertig bist", "Escuchando… toca ⏹ al terminar", "J'écoute… touche ⏹ quand tu as fini"],
  ["Gradium is writing your words…", "Ich schreibe deine Worte auf…", "Escribo tus palabras…", "J'écris tes mots…"],
  ["Voice note", "Sprachnachricht", "Nota de voz", "Message vocal"],
  ["Your photo", "Dein Foto", "Tu foto", "Ta photo"],
  ["an aeroplane", "ein Flugzeug", "un avión", "un avion"],
  ["a laptop", "ein Laptop", "un portátil", "un ordinateur portable"],
  ["a steam train", "eine Dampflok", "un tren de vapor", "un train à vapeur"],
  ["a racing car", "ein Rennauto", "un coche de carreras", "une voiture de course"],
  ["a sunflower", "eine Sonnenblume", "un girasol", "un tournesol"],
  ["the human heart", "das menschliche Herz", "el corazón humano", "le cœur humain"],
  ["a space rocket", "eine Weltraumrakete", "un cohete espacial", "une fusée spatiale"],
  ["a T-rex skeleton", "ein T-Rex-Skelett", "un esqueleto de T-rex", "un squelette de T-rex"],
  ["First Discovery", "Erste Entdeckung", "Primer descubrimiento", "Première découverte"],
  ["Part Detective", "Teile-Detektiv", "Detective de piezas", "Détective des pièces"],
  ["Quiz Rookie", "Quiz-Neuling", "Novato del quiz", "Débutant du quiz"],
  ["Perfect Score", "Volle Punktzahl", "Puntuación perfecta", "Score parfait"],
  ["World Traveler", "Weltreisender", "Viajero del mundo", "Globe-trotteur"],
  ["Curious Cub", "Neugieriges Junges", "Cachorro curioso", "Petit curieux"],
  ["Little Explorer", "Kleiner Entdecker", "Pequeño explorador", "Petit explorateur"],
  ["Junior Scientist", "Junior-Forscher", "Científico junior", "Scientifique junior"],
  ["Gadget Guru", "Technik-Profi", "Gurú de los inventos", "As des gadgets"],
  ["Mega Inventor", "Mega-Erfinder", "Megainventor", "Méga inventeur"],
  ["Galaxy Genius", "Galaxie-Genie", "Genio galáctico", "Génie galactique"],
  // Loading
  ["Looking closely…", "Ich schaue genau hin…", "Mirando de cerca…", "Je regarde de près…"],
  ["Fact of the day", "Fakt des Tages", "Dato del día", "Le fait du jour"],
  ["Did you know?", "Wusstest du?", "¿Sabías que?", "Le savais-tu ?"],
  ["Listening", "Zuhören", "Escuchar", "Écouter"],
  ["Understanding", "Verstehen", "Entender", "Comprendre"],
  ["Drawing your photo", "Dein Foto zeichnen", "Dibujar tu foto", "Dessiner ta photo"],
  ["Drawing every part", "Jedes Teil zeichnen", "Dibujar cada parte", "Dessiner chaque partie"],
  ["Finding fun facts", "Lustige Fakten suchen", "Buscar datos curiosos", "Chercher des faits amusants"],
  ["Drawing every part…", "Ich zeichne jedes Teil…", "Dibujando cada parte…", "Je dessine chaque partie…"],
  ["Oops!", "Hoppla!", "¡Ups!", "Oups !"],
  ["I could not work out what this is. Try another photo, or tell me in a few words.", "Ich weiß nicht, was das ist. Probier ein anderes Foto oder sag es mir in ein paar Worten.", "No sé qué es esto. Prueba otra foto o dímelo con pocas palabras.", "Je ne sais pas ce que c'est. Essaie une autre photo ou dis-le-moi en quelques mots."],
  ["I could not draw this one. Try again, or try something else.", "Das konnte ich nicht zeichnen. Versuch es nochmal oder mit etwas anderem.", "No pude dibujarlo. Inténtalo otra vez o prueba otra cosa.", "Je n'ai pas pu le dessiner. Réessaie ou essaie autre chose."],
  ["Try again", "Nochmal versuchen", "Intentar de nuevo", "Réessayer"],
  ["Back", "Zurück", "Atrás", "Retour"],
  // Explore
  ["Parts found", "Gefundene Teile", "Partes encontradas", "Parties trouvées"],
  ["Drawing", "Zeichnung", "Dibujo", "Dessin"],
  ["Real", "Echt", "Real", "Réel"],
  ["3D layers", "3D-Ebenen", "Capas 3D", "Calques 3D"],
  ["Tap any glowing dot or name on the picture!", "Tippe auf einen leuchtenden Punkt oder Namen im Bild!", "¡Toca un punto brillante o un nombre en el dibujo!", "Touche un point lumineux ou un nom sur l'image !"],
  ["Thinking about", "Ich denke nach über", "Pensando en", "Je réfléchis à"],
  ["Listen", "Anhören", "Escuchar", "Écouter"],
  ["Stop", "Stopp", "Parar", "Stop"],
  ["Explore more", "Mehr entdecken", "Explorar más", "En savoir plus"],
  ["Hear again", "Nochmal hören", "Escuchar otra vez", "Réécouter"],
  ["Deep dive", "Genauer hingeschaut", "A fondo", "En détail"],
  ["Quiz me!", "Quiz starten!", "¡Hazme un quiz!", "Quiz !"],
  ["Fun facts from the web", "Lustige Fakten aus dem Netz", "Datos curiosos de la web", "Faits amusants du web"],
  ["Explore something new", "Etwas Neues entdecken", "Explorar algo nuevo", "Explorer autre chose"],
  ["Zoom the picture", "Bild zoomen", "Hacer zoom", "Zoomer l'image"],
  ["Zoom in", "Vergrößern", "Acercar", "Agrandir"],
  ["Zoom out", "Verkleinern", "Alejar", "Réduire"],
  // Quiz + results
  ["Question", "Frage", "Pregunta", "Question"],
  ["Spot it", "Finde es", "Encuéntralo", "Repère-le"],
  ["Riddle", "Rätsel", "Adivinanza", "Devinette"],
  ["Picture round", "Bilderrunde", "Ronda de imágenes", "Manche en images"],
  ["What is the glowing part called?", "Wie heißt das leuchtende Teil?", "¿Cómo se llama la parte que brilla?", "Comment s'appelle la partie qui brille ?"],
  ["Which part is this?", "Welches Teil ist das?", "¿Qué parte es esta?", "Quelle partie est-ce ?"],
  ["Brilliant! +20 XP", "Super! +20 XP", "¡Genial! +20 XP", "Bravo ! +20 XP"],
  ["See my score", "Meine Punkte", "Ver mi puntuación", "Voir mon score"],
  ["Next question ➜", "Nächste Frage ➜", "Siguiente pregunta ➜", "Question suivante ➜"],
  ["combo!", "Combo!", "¡combo!", "combo !"],
  ["PERFECT! You are an expert!", "PERFEKT! Du bist ein Profi!", "¡PERFECTO! ¡Eres un experto!", "PARFAIT ! Tu es un expert !"],
  ["Awesome try! Explore again to get all 3 stars.", "Toller Versuch! Entdecke weiter für alle 3 Sterne.", "¡Buen intento! Explora más para ganar las 3 estrellas.", "Bel essai ! Explore encore pour gagner les 3 étoiles."],
  ["Play again", "Nochmal spielen", "Jugar otra vez", "Rejouer"],
  ["Back to exploring", "Weiter entdecken", "Volver a explorar", "Retour à l'exploration"],
  ["New adventure", "Neues Abenteuer", "Nueva aventura", "Nouvelle aventure"],
  // Toasts
  ["Please pick a picture", "Bitte wähle ein Bild", "Elige una imagen", "Choisis une image"],
  ["Hmm, I could not open that picture.", "Hmm, das Bild kann ich nicht öffnen.", "Mmm, no puedo abrir esa imagen.", "Hmm, je ne peux pas ouvrir cette image."],
  ["Hold on longer and talk", "Halte länger und sprich", "Mantén pulsado y habla", "Reste appuyé et parle"],
  ["Got it!", "Verstanden!", "¡Entendido!", "Compris !"],
  ["I did not hear words. Try again?", "Ich habe keine Wörter gehört. Nochmal?", "No oí palabras. ¿Otra vez?", "Je n'ai pas entendu de mots. On réessaie ?"],
  ["I could not hear that. Try again?", "Das habe ich nicht gehört. Nochmal?", "No te he oído. ¿Otra vez?", "Je n'ai pas entendu. On réessaie ?"],
  ["I need microphone permission", "Ich brauche Zugriff auf das Mikrofon", "Necesito permiso para el micrófono", "J'ai besoin du micro"],
  ["Add a picture or tell me what to explore", "Füge ein Bild hinzu oder sag mir, was wir entdecken", "Añade una imagen o dime qué explorar", "Ajoute une image ou dis-moi quoi explorer"],
  ["You found EVERY part! Try the quiz!", "Du hast ALLE Teile gefunden! Mach das Quiz!", "¡Encontraste TODAS las partes! ¡Haz el quiz!", "Tu as trouvé TOUTES les parties ! Fais le quiz !"],
  ["Buddy is thinking too hard… tap again!", "Buddy denkt zu viel nach… tipp nochmal!", "Buddy piensa demasiado… ¡toca otra vez!", "Buddy réfléchit trop… touche encore !"],
  ["Could not dig deeper right now.", "Gerade kann ich nicht tiefer graben.", "Ahora no puedo profundizar más.", "Impossible d'aller plus loin pour l'instant."],
  ["This picture needs more parts for a quiz.", "Für ein Quiz braucht das Bild mehr Teile.", "Este dibujo necesita más partes para un quiz.", "Cette image a besoin de plus de parties pour un quiz."],
  ["Explored again", "Nochmal entdeckt", "Explorado otra vez", "Exploré à nouveau"],
  ["Deep dive!", "Genauer hingeschaut!", "¡A fondo!", "En détail !"],
  ["Quiz finished", "Quiz geschafft", "Quiz terminado", "Quiz terminé"],
  ["PERFECT quiz!", "PERFEKTES Quiz!", "¡Quiz PERFECTO!", "Quiz PARFAIT !"],
  ["Correct!", "Richtig!", "¡Correcto!", "Correct !"],
  ["Artist at work", "Künstler am Werk", "Artista trabajando", "Artiste au travail"],
  ["Big idea!", "Tolle Idee!", "¡Gran idea!", "Super idée !"],
  ["Remix!", "Remix!", "¡Remix!", "Remix !"],
  ["Allow the microphone to talk to me", "Erlaube das Mikrofon, um mit mir zu sprechen", "Permite el micrófono para hablar conmigo", "Autorise le micro pour me parler"],
  ["I did not hear any words. Try again?", "Ich habe keine Wörter gehört. Nochmal?", "No oí ninguna palabra. ¿Otra vez?", "Je n'ai entendu aucun mot. On réessaie ?"],
  ["Tell me your idea first", "Sag mir zuerst deine Idee", "Primero cuéntame tu idea", "Dis-moi d'abord ton idée"],
  ["Hmm, I could not understand that idea. Try other words?", "Hmm, die Idee verstehe ich nicht. Andere Worte?", "Mmm, no entendí esa idea. ¿Otras palabras?", "Hmm, je n'ai pas compris. D'autres mots ?"],
  ["That change did not work. Try other words?", "Die Änderung hat nicht geklappt. Andere Worte?", "Ese cambio no funcionó. ¿Otras palabras?", "Ce changement n'a pas marché. D'autres mots ?"],
  ["Pick two different things to mix!", "Wähle zwei verschiedene Dinge zum Mischen!", "¡Elige dos cosas distintas para mezclar!", "Choisis deux choses différentes à mélanger !"],
  // Imagine
  ["Imagine anything", "Denk dir alles aus", "Imagina lo que sea", "Imagine tout ce que tu veux"],
  ["Invention lab", "Erfinder-Labor", "Laboratorio de inventos", "Labo des inventions"],
  ["Say it in your own words. I make your idea clear and draw it as pictures you can explore.", "Sag es mit deinen Worten. Ich mache deine Idee klar und zeichne Bilder, die du entdecken kannst.", "Dilo con tus palabras. Aclaro tu idea y la dibujo en imágenes para explorar.", "Dis-le avec tes mots. Je rends ton idée claire et je la dessine en images à explorer."],
  ["Mix two things into a brand-new invention. I design it, draw it and give it a name.", "Mische zwei Dinge zu einer neuen Erfindung. Ich entwerfe sie, zeichne sie und gebe ihr einen Namen.", "Mezcla dos cosas en un invento nuevo. Lo diseño, lo dibujo y le pongo nombre.", "Mélange deux choses en une nouvelle invention. Je la conçois, la dessine et lui donne un nom."],
  ["Imagine mode", "Ausdenk-Modus", "Modo imaginar", "Mode imaginer"],
  ["Wish", "Wunsch", "Deseo", "Souhait"],
  ["Invent", "Erfinden", "Inventar", "Inventer"],
  ["I wish I could see…", "Ich möchte sehen…", "Me gustaría ver…", "J'aimerais voir…"],
  ["Make it", "Los!", "¡Hazlo!", "Vas-y"],
  ["Turning your words into a clear plan…", "Ich mache aus deinen Worten einen klaren Plan…", "Convierto tus palabras en un plan claro…", "Je transforme tes mots en un plan clair…"],
  ["a dragon that is also a fire truck", "ein Drache, der auch ein Feuerwehrauto ist", "un dragón que también es un camión de bomberos", "un dragon qui est aussi un camion de pompiers"],
  ["why do volcanoes go boom", "warum Vulkane explodieren", "por qué explotan los volcanes", "pourquoi les volcans explosent"],
  ["what is inside my body", "was in meinem Körper ist", "qué hay dentro de mi cuerpo", "ce qu'il y a dans mon corps"],
  ["how big are the planets", "wie groß die Planeten sind", "qué tamaño tienen los planetas", "quelle taille ont les planètes"],
  ["where did dinosaurs live", "wo Dinosaurier lebten", "dónde vivían los dinosaurios", "où vivaient les dinosaures"],
  ["how a rocket gets to space", "wie eine Rakete ins All kommt", "cómo llega un cohete al espacio", "comment une fusée va dans l'espace"],
  ["Surprise me", "Überrasch mich", "Sorpréndeme", "Surprends-moi"],
  ["You said", "Du hast gesagt", "Dijiste", "Tu as dit"],
  ["Diagram", "Diagramm", "Diagrama", "Schéma"],
  ["Chart", "Grafik", "Gráfico", "Graphique"],
  ["Map", "Karte", "Mapa", "Carte"],
  ["Drawing…", "Ich zeichne…", "Dibujando…", "Je dessine…"],
  ["This one did not work", "Das hat nicht geklappt", "Este no funcionó", "Celle-ci n'a pas marché"],
  ["All pictures", "Alle Bilder", "Todas las imágenes", "Toutes les images"],
  ["Change it", "Ändere es", "Cámbialo", "Change-le"],
  ["Tell me what to change. I redraw it as a new version.", "Sag mir, was ich ändern soll. Ich zeichne eine neue Version.", "Dime qué cambiar. Lo redibujo como nueva versión.", "Dis-moi quoi changer. Je le redessine en nouvelle version."],
  ["make it bigger…", "mach es größer…", "hazlo más grande…", "fais-le plus grand…"],
  ["put it underwater", "unter Wasser", "bajo el agua", "sous l'eau"],
  ["make it night time", "bei Nacht", "de noche", "la nuit"],
  ["send it to space", "ab ins All", "al espacio", "dans l'espace"],
  ["show the inside", "zeig das Innere", "muestra el interior", "montre l'intérieur"],
  ["make it rainbow coloured", "in Regenbogenfarben", "con colores del arcoíris", "aux couleurs de l'arc-en-ciel"],
  ["add a dinosaur", "mit Dinosaurier", "añade un dinosaurio", "ajoute un dinosaure"],
  ["label more parts", "mehr Teile beschriften", "nombra más partes", "nomme plus de parties"],
  ["make it simpler", "einfacher machen", "hazlo más simple", "plus simple"],
  ["zoom into the middle part", "die Mitte vergrößern", "acerca la parte central", "zoome sur le milieu"],
  ["show it from the side", "von der Seite zeigen", "muéstralo de lado", "montre-le de côté"],
  ["show it as a pie chart", "als Kreisdiagramm", "como gráfico circular", "en camembert"],
  ["show it as a bar chart", "als Balkendiagramm", "como gráfico de barras", "en barres"],
  ["add more items", "mehr Einträge", "añade más elementos", "ajoute des éléments"],
  ["make it a timeline", "als Zeitstrahl", "como línea de tiempo", "en frise chronologique"],
  ["mark the capital cities", "Hauptstädte markieren", "marca las capitales", "marque les capitales"],
  ["show the whole world", "die ganze Welt zeigen", "muestra el mundo entero", "montre le monde entier"],
  ["add the big rivers", "große Flüsse zeigen", "añade los grandes ríos", "ajoute les grands fleuves"],
  ["zoom in closer", "näher heran", "acércate más", "zoome plus près"],
  ["Explore its parts", "Teile entdecken", "Explorar sus partes", "Explorer ses parties"],
  ["Colour it in", "Ausmalen", "Colorearlo", "Le colorier"],
  ["Save picture", "Bild speichern", "Guardar imagen", "Enregistrer l'image"],
  ["New wish", "Neuer Wunsch", "Nuevo deseo", "Nouveau souhait"],
  ["Drawing your new version…", "Ich zeichne deine neue Version…", "Dibujando tu nueva versión…", "Je dessine ta nouvelle version…"],
  ["This version did not work. Try another change.", "Diese Version hat nicht geklappt. Probier eine andere Änderung.", "Esta versión no funcionó. Prueba otro cambio.", "Cette version n'a pas marché. Essaie un autre changement."],
  ["First", "Erste", "Primera", "Première"],
  ["First version", "Erste Version", "Primera versión", "Première version"],
  ["Versions", "Versionen", "Versiones", "Versions"],
  ["Invent it", "Erfinden!", "¡Invéntalo!", "Invente-le"],
  ["That invention got stuck.", "Die Erfindung hat geklemmt.", "Ese invento se atascó.", "Cette invention est restée coincée."],
  ["Try again, or pick two other things.", "Versuch es nochmal oder wähle zwei andere Dinge.", "Inténtalo otra vez o elige otras dos cosas.", "Réessaie ou choisis deux autres choses."],
  ["Drawing your invention…", "Ich zeichne deine Erfindung…", "Dibujando tu invento…", "Je dessine ton invention…"],
  ["Inventor", "Erfinder", "Inventor", "Inventeur"],
  ["Your name", "Dein Name", "Tu nombre", "Ton nom"],
  ["Save my card", "Karte speichern", "Guardar mi tarjeta", "Enregistrer ma carte"],
  ["First thing", "Erstes Ding", "Primera cosa", "Première chose"],
  ["Second thing", "Zweites Ding", "Segunda cosa", "Deuxième chose"],
  ["Speak", "Sprechen", "Hablar", "Parler"],
  ["Stop recording", "Aufnahme stoppen", "Parar grabación", "Arrêter l'enregistrement"],
  ["Tap to stop", "Tippen zum Stoppen", "Toca para parar", "Touche pour arrêter"],
  ["a bicycle", "ein Fahrrad", "una bicicleta", "un vélo"],
  ["an umbrella", "ein Regenschirm", "un paraguas", "un parapluie"],
  ["a robot", "ein Roboter", "un robot", "un robot"],
  ["a helicopter", "ein Hubschrauber", "un helicóptero", "un hélicoptère"],
  ["a skateboard", "ein Skateboard", "un monopatín", "un skateboard"],
  ["an octopus", "ein Oktopus", "un pulpo", "une pieuvre"],
  ["a tractor", "ein Traktor", "un tractor", "un tracteur"],
  ["a hot air balloon", "ein Heißluftballon", "un globo aerostático", "une montgolfière"],
  ["a rocket", "eine Rakete", "un cohete", "une fusée"],
  ["a sneaker", "ein Turnschuh", "una zapatilla", "une basket"],
  ["a turtle", "eine Schildkröte", "una tortuga", "une tortue"],
  // Paint
  ["Paint Studio", "Malstudio", "Estudio de pintura", "Atelier peinture"],
  ["Draw anything you like. Then press ✨ Bring it to life and I will explore your drawing!", "Male, was du willst. Drück dann ✨ Erwecke es zum Leben und ich entdecke dein Bild!", "Dibuja lo que quieras. Luego pulsa ✨ Dale vida y exploraré tu dibujo.", "Dessine ce que tu veux. Puis appuie sur ✨ Donne-lui vie et j'explorerai ton dessin !"],
  ["Crayon", "Wachsmalstift", "Crayón", "Crayon"],
  ["Rainbow", "Regenbogen", "Arcoíris", "Arc-en-ciel"],
  ["Eraser", "Radiergummi", "Goma", "Gomme"],
  ["Stickers", "Sticker", "Pegatinas", "Autocollants"],
  ["Undo", "Rückgängig", "Deshacer", "Annuler"],
  ["Clear", "Löschen", "Borrar", "Effacer"],
  ["Hide the outline", "Umriss ausblenden", "Ocultar el contorno", "Masquer le contour"],
  ["Colour in the picture", "Bild ausmalen", "Colorear la imagen", "Colorier l'image"],
  ["Save my painting", "Bild speichern", "Guardar mi dibujo", "Enregistrer mon dessin"],
  ["Bring it to life!", "Erwecke es zum Leben!", "¡Dale vida!", "Donne-lui vie !"],
  ["Switching language…", "Sprache wird gewechselt…", "Cambiando idioma…", "Changement de langue…"],
  ["Colours from the picture", "Farben aus dem Bild", "Colores del dibujo", "Couleurs de l'image"],
  ["Peek", "Spicken", "Mirar", "Coup d'œil"],
  ["Hold to see the picture", "Gedrückt halten, um das Bild zu sehen", "Mantén pulsado para ver la imagen", "Reste appuyé pour voir l'image"],
  ["Show or hide the original picture", "Originalbild zeigen oder verstecken", "Mostrar u ocultar la imagen original", "Afficher ou masquer l'image d'origine"],
  ["Colour copycat!", "Farben-Kopierer!", "¡Copión de colores!", "Copieur de couleurs !"],
  ["Designing your invention…", "Ich entwerfe deine Erfindung…", "Diseñando tu invento…", "Je conçois ton invention…"],
  ["Sketching it…", "Ich skizziere sie…", "Haciendo el boceto…", "Je fais le croquis…"],
  ["Naming every part…", "Ich benenne jedes Teil…", "Nombrando cada parte…", "Je nomme chaque partie…"],
  ["Blueprint", "Bauplan", "Plano", "Plan"],
  ["Point the camera at something you want to explore", "Halte die Kamera auf etwas, das du entdecken willst", "Apunta la cámara a algo que quieras explorar", "Vise quelque chose que tu veux explorer"],
  ["Cancel", "Abbrechen", "Cancelar", "Annuler"],
  ["Take photo", "Foto machen", "Hacer foto", "Prendre la photo"],
  ["Switch camera", "Kamera wechseln", "Cambiar cámara", "Changer de caméra"],
  ["I could not open the camera. Choose a photo instead.", "Ich kann die Kamera nicht öffnen. Wähle stattdessen ein Foto.", "No puedo abrir la cámara. Elige una foto.", "Je ne peux pas ouvrir la caméra. Choisis plutôt une photo."],
  // Spoken quiz lines
  ["Yes!", "Ja!", "¡Sí!", "Oui !"],
  ["Almost! It is the", "Fast! Es ist", "¡Casi! Es", "Presque ! C'est"],
];

const IDX: Record<Lang, number> = { de: 1, es: 2, fr: 3 };
const MAPS: Record<Lang, Map<string, string>> = { de: new Map(), es: new Map(), fr: new Map() };
for (const row of ROWS) {
  for (const l of Object.keys(IDX) as Lang[]) MAPS[l].set(row[0], row[IDX[l]] as string);
}

// Strings with a changing part: [pattern, translator]
const PATTERNS: [RegExp, Record<Lang, (m: RegExpMatchArray, t: (s: string) => string) => string>][] = [
  [/^(\+\d+ XP) · (.+)$/s, { de: (m, t) => `${m[1]} · ${t(m[2] ?? "")}`, es: (m, t) => `${m[1]} · ${t(m[2] ?? "")}`, fr: (m, t) => `${m[1]} · ${t(m[2] ?? "")}` }],
  [/^Found: (.+)$/s, { de: (m) => `Gefunden: ${m[1]}`, es: (m) => `Encontrado: ${m[1]}`, fr: (m) => `Trouvé : ${m[1]}` }],
  [/^New world: (.+)$/s, { de: (m) => `Neue Welt: ${m[1]}`, es: (m) => `Nuevo mundo: ${m[1]}`, fr: (m) => `Nouveau monde : ${m[1]}` }],
  [/^Invented: (.+)$/s, { de: (m) => `Erfunden: ${m[1]}`, es: (m) => `Inventado: ${m[1]}`, fr: (m) => `Inventé : ${m[1]}` }],
  [/^New picture: (.+)$/s, { de: () => "Neues Bild", es: () => "Nueva imagen", fr: () => "Nouvelle image" }],
  [/^Combo x(\d+)!$/s, { de: (m) => `Combo x${m[1]}!`, es: (m) => `¡Combo x${m[1]}!`, fr: (m) => `Combo x${m[1]} !` }],
  [/^Level (\d+)! You are a (.+)!$/s, { de: (m, t) => `Level ${m[1]}! Du bist ${t(m[2] ?? "")}!`, es: (m, t) => `¡Nivel ${m[1]}! ¡Eres ${t(m[2] ?? "")}!`, fr: (m, t) => `Niveau ${m[1]} ! Tu es ${t(m[2] ?? "")} !` }],
  [/^New badge: (.+)$/s, { de: (m, t) => `Neues Abzeichen: ${t(m[1] ?? "")}`, es: (m, t) => `Nueva insignia: ${t(m[1] ?? "")}`, fr: (m, t) => `Nouveau badge : ${t(m[1] ?? "")}` }],
  [/^It's the (.+)$/s, { de: (m) => `Es ist: ${m[1]}`, es: (m) => `Es: ${m[1]}`, fr: (m) => `C'est : ${m[1]}` }],
  [/^with (\d+) picture rounds$/s, { de: (m) => `mit ${m[1]} Bilderrunden`, es: (m) => `con ${m[1]} rondas de imágenes`, fr: (m) => `avec ${m[1]} manches en images` }],
  [/^(\d+) versions$/s, { de: (m) => `${m[1]} Versionen`, es: (m) => `${m[1]} versiones`, fr: (m) => `${m[1]} versions` }],
  [/^Invention No\. (\d+)$/s, { de: (m) => `Erfindung Nr. ${m[1]}`, es: (m) => `Invento n.º ${m[1]}`, fr: (m) => `Invention n° ${m[1]}` }],
  [/^Colour in: (.+)\. The lines stay on top\.$/s, { de: (m) => `Ausmalen: ${m[1]}. Die Linien bleiben oben.`, es: (m) => `Colorea: ${m[1]}. Las líneas quedan encima.`, fr: (m) => `Colorie : ${m[1]}. Les traits restent au-dessus.` }],
  [/^Question (\d+) \/ (\d+)$/s, { de: (m) => `Frage ${m[1]} / ${m[2]}`, es: (m) => `Pregunta ${m[1]} / ${m[2]}`, fr: (m) => `Question ${m[1]} / ${m[2]}` }],
];

// Leading / trailing emoji and symbols are kept as they are.
const EDGE_START = /^[\s\p{Extended_Pictographic}️‍←→↩⬇■⏹✔✕–-]+/u;
const EDGE_END = /[\s\p{Extended_Pictographic}️‍]+$/u;

export function tr(text: string, lang: string): string {
  if (!(lang in IDX)) return text;
  const l = lang as Lang;
  const lead = text.match(EDGE_START)?.[0] ?? "";
  const rest = text.slice(lead.length);
  const trail = rest.match(EDGE_END)?.[0] ?? "";
  const core = rest.slice(0, rest.length - trail.length);
  if (!core) return text;
  const direct = MAPS[l].get(core);
  if (direct !== undefined) return `${lead}${direct}${trail}`;
  for (const [re, fns] of PATTERNS) {
    const m = core.match(re);
    if (m) return `${lead}${fns[l](m, (s) => tr(s, lang))}${trail}`;
  }
  return text;
}

// ---------------------------------------------------------------------------
// DOM translator
// ---------------------------------------------------------------------------

const ATTRS = ["placeholder", "aria-label", "title"];
const SKIP = "svg, code, textarea, script, style, .exp, .analogy, .wow, .deep, .tr-understood, .inv-story, .inv-parts, .mini-fact, .fact-card p";

const origText = new WeakMap<Text, string>();
const lastText = new WeakMap<Text, string>();

function translateText(node: Text, lang: string): void {
  const cur = node.nodeValue ?? "";
  const known = lastText.get(node);
  // React (or anything) changed the text since we last touched it: new original.
  if (known === undefined || cur !== known) origText.set(node, cur);
  const orig = origText.get(node) ?? cur;
  if (!orig.trim()) return;
  const parent = node.parentElement;
  if (parent && parent.closest(SKIP)) return;
  const next = lang === "en" ? orig : tr(orig, lang);
  if (next !== cur) node.nodeValue = next;
  lastText.set(node, next);
}

function translateAttrs(el: Element, lang: string): void {
  for (const a of ATTRS) {
    if (!el.hasAttribute(a)) continue;
    const key = `data-i18n-${a}`;
    const cur = el.getAttribute(a) ?? "";
    const last = el.getAttribute(`${key}-last`);
    if (last === null || cur !== last) el.setAttribute(key, cur);
    const orig = el.getAttribute(key) ?? cur;
    const next = lang === "en" ? orig : tr(orig, lang);
    if (next !== cur) el.setAttribute(a, next);
    el.setAttribute(`${key}-last`, next);
  }
}

function walk(root: Node, lang: string): void {
  if (root.nodeType === Node.TEXT_NODE) {
    translateText(root as Text, lang);
    return;
  }
  if (!(root instanceof Element)) return;
  if (root.matches("svg")) return;
  translateAttrs(root, lang);
  const tw = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, {
    acceptNode: (n) => (n instanceof Element && n.matches("svg") ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
  });
  let n: Node | null = tw.nextNode();
  while (n) {
    if (n.nodeType === Node.TEXT_NODE) translateText(n as Text, lang);
    else if (n instanceof Element) translateAttrs(n, lang);
    n = tw.nextNode();
  }
}

/** Keep everything under `root` in `lang`. Returns a stop function. */
export function startTranslator(root: HTMLElement, lang: string): () => void {
  document.documentElement.lang = lang;
  let busy = false;
  const run = (fn: () => void) => {
    if (busy) return;
    busy = true;
    try {
      fn();
    } finally {
      busy = false;
    }
  };
  run(() => walk(root, lang));
  const obs = new MutationObserver((muts) => {
    run(() => {
      for (const m of muts) {
        if (m.type === "characterData") walk(m.target, lang);
        else if (m.type === "attributes" && m.target instanceof Element) translateAttrs(m.target, lang);
        else m.addedNodes.forEach((n) => walk(n, lang));
      }
    });
    obs.takeRecords();
  });
  obs.observe(root, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATTRS });
  return () => obs.disconnect();
}
