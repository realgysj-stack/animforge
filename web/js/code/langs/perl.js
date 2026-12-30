// Perl 5 client generator for the AnimForge REST API.
// Emits a self-contained script that uses core modules only: HTTP::Tiny,
// JSON::PP and Getopt::Long all ship with Perl, so nothing comes from CPAN.

const DEFAULT_URL = 'http://127.0.0.1:8770';
const DEFAULT_SCENE = 'examples/scenes/spinner.json';

function quote(value) {
  // A Perl single-quoted literal interpolates nothing, so @, $, % and double
  // quotes stay inert; only the backslash and the quote itself need escaping.
  return `'${String(value).replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
}

function readOptions(opts) {
  return {
    baseUrl: opts.baseUrl || DEFAULT_URL,
    scenePath: opts.scenePath || DEFAULT_SCENE,
    format: opts.format || 'mp4',
    quality: opts.quality || 'standard',
    out: opts.out || ''
  };
}

export default {
  id: 'perl',
  label: 'Perl',
  ext: 'pl',
  family: 'scripting',

  client(opts = {}) {
    const o = readOptions(opts);
    const lines = [
      '#!/usr/bin/env perl',
      '# Render an AnimForge scene over HTTP using only core Perl modules.',
      'use strict;',
      'use warnings;',
      'use HTTP::Tiny;',
      'use JSON::PP;',
      'use Getopt::Long qw(GetOptions);',
      '',
      `my $base = $ENV{ANIMFORGE_URL} || ${quote(o.baseUrl)};`,
      '$base =~ s{/+$}{};',
      `my %opt = (scene => ${quote(o.scenePath)},`,
      `           format => ${quote(o.format)}, quality => ${quote(o.quality)},`,
      `           out => ${quote(o.out)});`,
      '',
      `GetOptions('scene=s' => \\$opt{scene}, 'format=s' => \\$opt{format},`,
      `    'quality=s' => \\$opt{quality}, 'out=s' => \\$opt{out})`,
      `    or fail('bad command line arguments');`,
      '',
      'my $json = JSON::PP->new->allow_nonref;',
      `my $http = HTTP::Tiny->new(timeout => 600, agent => 'animforge-perl/1.0');`,
      '',
      `my $health = $http->get($base . '/health');`,
      `fail(describe($health)) unless $health->{success};`,
      'my $info = eval { $json->decode($health->{content}) } || {};',
      `print 'server online: version ', ($info->{version} // 'unknown'), "\\n";`,
      '',
      `my %payload = (scene_path => $opt{scene}, format => $opt{format},`,
      `               quality => $opt{quality});`,
      `$payload{out} = $opt{out} if length $opt{out};`,
      '',
      `my $res = $http->post($base . '/render', {`,
      `    headers => { 'content-type' => 'application/json' },`,
      '    content => $json->encode(\\%payload),',
      '});',
      `fail(describe($res)) unless $res->{success};`,
      'my $result = eval { $json->decode($res->{content}) } || {};',
      `printf "wrote %s (%d bytes)\\n", $result->{path} // 'unknown', $result->{bytes} // 0;`,
      'exit 0;',
      '',
      '# Turns a failed HTTP::Tiny response into one readable message: the API',
      '# sends {"error": "..."}, so prefer that over the raw status line.',
      'sub describe {',
      '    my ($res) = @_;',
      `    my $body = $res->{content} // '';`,
      `    $body =~ s/\\s+\\z//;`,
      '    my $parsed = eval { JSON::PP->new->decode($body) };',
      `    return $parsed->{error} if ref $parsed eq 'HASH' && $parsed->{error};`,
      '    my $status = $res->{status} // 0;',
      `    my $reason = $res->{reason} // 'request failed';`,
      `    return length $body ? "$status $reason: $body" : "$status $reason";`,
      '}',
      '',
      'sub fail {',
      '    my ($msg) = @_;',
      `    print STDERR "error: $msg\\n";`,
      '    exit 1;',
      '}',
      ''
    ];
    return lines.join('\n');
  },

  snippet(opts = {}) {
    const o = readOptions(opts);
    const lines = [
      'use HTTP::Tiny;',
      'use JSON::PP;',
      '',
      `my $base = ($ENV{ANIMFORGE_URL} || ${quote(o.baseUrl)}) =~ s{/+$}{}r;`,
      'my $body = JSON::PP->new->encode({',
      `    scene_path => ${quote(o.scenePath)},`,
      `    format     => ${quote(o.format)},`,
      `    quality    => ${quote(o.quality)},`,
      '});',
      `my $res = HTTP::Tiny->new(timeout => 600)->post("$base/render",`,
      `    { headers => { 'content-type' => 'application/json' }, content => $body });`,
      `die "render failed: $res->{status} $res->{reason}\\n" unless $res->{success};`,
      'my $out = JSON::PP->new->decode($res->{content});',
      `print "$out->{path} has $out->{bytes} bytes\\n";`,
      ''
    ];
    return lines.join('\n');
  }
};
