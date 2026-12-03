import imageModelVariants from './image-model-variants.json' with { type: 'json' };

export function seedreamEndpointVersion(model, version) {
  return /^ep-/i.test(model || '') && version === '5.5' ? version : undefined;
}

export function isSeedream55(model, version) {
  return model === imageModelVariants.seedream[0].id || seedreamEndpointVersion(model, version) === '5.5';
}
