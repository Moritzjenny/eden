"""Single houses of a map, matched by hand: what they are and the colour of their walls.

Where they stand, their outline, roof shape and height come from the survey (bake_models.py); this list adds what
the survey does not know. Seen on the aerial photograph (SWISSIMAGE 10 cm: tall houses lean on it and show a facade),
on the photographs of the inventory of cultural property (ch.babs.kulturgueter) and in the descriptions of the houses.

  at     a point inside the outline of the house (world metres: x east, z south)
  style  how its walls are painted (one of STYLES; the game's buildings.js knows what each means)
  wall   colour of the plaster
  roof   colour of the roof, where the photograph shows something else (a tarpaulin, scaffolding)
  front  the wall with the entrance looks this way (degrees: 0 east, 90 south, 180 west, 270 north)
  age    1: stood in 1880 … 5: built after 2000 (overrides what the old maps say)
  kind   only the solid of this kind (2 church, 3 church tower, 4 chapel), where two stand in one another
  arms   coats of arms painted on the front
"""
STYLES = [None, 'engadin', 'patrician', 'hotel', 'modern', 'barn', 'shed', 'church', 'tower', 'chapel', 'stone', 'hall', 'villa', 'keep', 'chalet']

WHITE, CREAM = '#f5f3ec', '#ebe4d2'

HOUSES = {
    'engadin': [
        # ---- Zuoz: Plaz, the square with the fountain
        dict(name='San Luzi', at=(17, 44), kind=2, style='church', wall=WHITE),
        dict(name='San Luzi (tower)', at=(23.2, 41.5), kind=3, style='tower', wall=WHITE),
        dict(name='Crusch Alva', at=(-9, 65), style='patrician', wall='#f3efe4', front=180, arms=True),      # the inn on the square, arms on its front
        dict(name='Chesa Planta', at=(-30, 33), style='patrician', wall='#f4f1e8', front=90, age=1),          # the double house of the Planta
        dict(name='Tuor', at=(-2.9, 26.1), style='keep', wall='#efebe0', age=1),                              # the tower of the Planta, 22 m
        dict(name='Plaz 8', at=(-63.9, 2.1), style='patrician', wall='#e6bc96', front=90),                    # salmon plaster, light roof
        dict(name='Plaz 6/7', at=(-93.9, 21.2), style='patrician', wall='#f2eee4', front=0),
        dict(name='Plaz 4/5', at=(-74, 62), style='patrician', wall='#f1ede2', front=270),
        dict(name='Plaz 1-3', at=(-40, 73), style='patrician', wall='#f4f0e6', front=270),
        # ---- up the Stradun
        dict(name='Chasa Pult', at=(-20.8, -79.9), style='patrician', wall='#c9805c', roof='#4d5863', front=90, age=1),   # orange-red plaster, sheet roof (under a tarpaulin on the photograph)
        dict(name='Chasa Pult (rear)', at=(-9.9, -91.8), style='engadin', wall='#c9c3b6', roof='#565a5e', age=1),
        dict(name='Santa Chatrigna', at=(56, -115.9), kind=4, style='chapel', wall='#f2ecdd', front=90),
        dict(name='Santa Chatrigna (tower)', at=(50.2, -109.5), kind=3, style='tower', wall='#f2ecdd'),
        # ---- down the Stradun: the chapel at the lower end of the village
        dict(name='San Bastiaun', at=(-51.3, 297.5), kind=4, style='chapel', wall='#dcbd7c', front=270),      # ochre front, round-arched door
        dict(name='San Bastiaun', at=(-47.9, 300.9), kind=4, style='chapel', wall='#dcbd7c'),
        # ---- Lyceum Alpinum, on the terrace above the village
        dict(name='Lyceum Alpinum', at=(12, -288), style='hotel', wall=CREAM, front=90, age=2),
        dict(name='Lyceum Alpinum', at=(53, -284), style='hotel', wall=CREAM, front=90, age=2),
        dict(name='Lyceum Alpinum', at=(25, -297), style='hotel', wall=CREAM, front=90, age=2),
        dict(name='Lyceum Alpinum', at=(63.6, -282), style='hotel', wall=CREAM, front=90, age=2),
        dict(name='Lyceum (house with the dormers)', at=(108, -315), style='hotel', wall='#efe9da', front=90, age=2),
        dict(name='Lyceum', at=(83, -331), style='villa', wall='#efe9da', age=2),
        dict(name='Lyceum', at=(-6, -254), style='hotel', wall=WHITE, front=90, age=2),                        # in scaffolding on the photograph
        dict(name='Lyceum (sports hall)', at=(57, -206), style='hall', wall='#d9d4c8', age=4),
        dict(name='Lyceum (sports hall)', at=(27, -196), style='hall', wall='#d9d4c8', age=4),
        dict(name='Lyceum (new house)', at=(-58, -227), style='modern', wall='#8c5c42', age=5),                # rust-brown cladding
        dict(name='Lyceum (new house)', at=(-61, -188), style='modern', wall='#d8d4cb', age=5),
        # ---- Hotel Castell, on its hill west of the village
        dict(name='Hotel Castell', at=(-814.2, 448), style='hotel', wall=WHITE, front=90, age=2),
        dict(name='Hotel Castell', at=(-820, 450), style='hotel', wall=WHITE, front=90, age=2),
        dict(name='Hotel Castell', at=(-792.2, 467), style='hotel', wall=WHITE, front=90, age=2),
        dict(name='Chesa Chastlatsch', at=(-878, 427), style='modern', wall='#e4e2dc', front=90, age=5),
    ],
}
