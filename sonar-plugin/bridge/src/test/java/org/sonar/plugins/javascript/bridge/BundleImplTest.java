/*
 * SonarQube JavaScript Plugin
 * Copyright (C) SonarSource Sàrl
 * mailto:info AT sonarsource DOT com
 *
 * You can redistribute and/or modify this program under the terms of
 * the Sonar Source-Available License Version 1, as published by SonarSource Sàrl.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.
 * See the Sonar Source-Available License for more details.
 *
 * You should have received a copy of the Sonar Source-Available License
 * along with this program; if not, see https://sonarsource.com/license/ssal/
 */
package org.sonar.plugins.javascript.bridge;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import java.nio.file.Path;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.sonar.api.scanner.ResourceFetcher;
import org.sonar.scanner.plugin.api.impl.config.MapSettings;
import org.sonar.scanner.plugin.api.impl.utils.DefaultTempFolder;

class BundleImplTest {

  @TempDir
  Path workDir;

  @Test
  void should_extract_from_jar_without_a_fetcher_even_on_restart() throws Exception {
    var bundle = new BundleImpl();
    var temp = new DefaultTempFolder(workDir.toFile(), true);
    var config = new MapSettings().asConfig();

    bundle.deploy(config, temp);
    bundle.deploy(config, temp);

    assertThat(Path.of(bundle.startServerScript())).isRegularFile().startsWith(workDir);
  }

  @Test
  void should_use_legacy_path_when_fetching_is_unsupported() throws Exception {
    var fetcher = mock(ResourceFetcher.class);
    when(fetcher.fetchAndExtract("javascript", BundleImpl.BRIDGE_RESOURCE)).thenThrow(
      new IllegalArgumentException("Unsupported resource")
    );
    var bundle = new BundleImpl(fetcher);
    var config = new MapSettings().setProperty(
      BridgeServerImpl.SONARLINT_BUNDLE_PATH,
      workDir.toString()
    );

    bundle.deploy(config.asConfig(), new DefaultTempFolder(workDir.toFile(), true));

    assertThat(bundle.startServerScript()).isEqualTo(
      workDir.resolve(BundleImpl.DEFAULT_STARTUP_SCRIPT).toString()
    );
    assertThat(workDir).isEmptyDirectory();
  }

  @Test
  void should_use_matching_jar_instead_of_stale_ide_path_when_fetch_fails() throws Exception {
    var fetcher = mock(ResourceFetcher.class);
    when(fetcher.fetchAndExtract("javascript", BundleImpl.BRIDGE_RESOURCE)).thenThrow(
      new IllegalStateException("Checksum mismatch")
    );
    var bundle = new BundleImpl(fetcher);
    var config = new MapSettings().setProperty(
      BridgeServerImpl.SONARLINT_BUNDLE_PATH,
      "old-bridge"
    );

    bundle.deploy(config.asConfig(), new DefaultTempFolder(workDir.toFile(), true));

    assertThat(Path.of(bundle.startServerScript())).isRegularFile().startsWith(workDir);
  }
}
