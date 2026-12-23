module.exports = () => {
  const key = process.env.AIPROXY_API_KEY?.trim()
  if (!key) throw Error('Missing AIPROXY_API_KEY')
  return key
}
