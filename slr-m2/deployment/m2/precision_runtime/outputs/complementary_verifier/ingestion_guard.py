"""An optional selectional check for a food or drink object."""


class IngestionGuard:
    def __init__(self, labels, groups):
        self.intent = {labels[word] for word in ('Muốn', 'Thích', 'Cần')}
        self.verbs = {labels['Ăn'], labels['Uống']}
        self.compatible = {labels[word]: labels['Ăn'] for word in groups['prepared_food']}
        self.compatible.update({labels[word]: labels['Uống'] for word in groups['drink']})

    @staticmethod
    def confident(candidates):
        if not candidates or candidates[0]['score'] < .90:
            return None
        if len(candidates) > 1 and candidates[0]['score'] - candidates[1]['score'] < .60:
            return None
        return candidates[0]['class_id']

    def correct(self, shortlist, base=None):
        ids = [items[0]['class_id'] if items else None for items in shortlist]
        selected = ids.copy() if base is None else list(base)
        for i in range(1, len(ids) - 1):
            if selected[i] != ids[i] or ids[i] not in self.verbs:
                continue
            left = self.confident(shortlist[i - 1])
            right = self.confident(shortlist[i + 1])
            target = self.compatible.get(right)
            if left in self.intent and target is not None and target != ids[i]:
                alternative = next((row for row in shortlist[i][:3] if row['class_id'] == target), None)
                if alternative and alternative['score'] >= .02:
                    selected[i] = target
        return selected
